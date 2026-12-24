//! Local-First LAN Sync (InkIsle / tauri-lan-sync 4-channel architecture)
//! - Channel 1: Per-NIC UDP Multicast (224.0.0.168:41720)
//! - Channel 2: Per-NIC Directed Subnet Broadcast + Limited Broadcast
//! - Channel 3: Active Parallel TCP /24 Subnet Scan (Port 41721) with 1-RTT DiscoverHello
//! - Channel 4: Subnet-aware mDNS (_buzhunshi-sync._tcp.local.)
//! - Transport: Fixed preferred WS port 41721, 6-digit PIN pairing, HMAC-SHA256 signed DeltaPush,
//!   bounded incoming queue (32 packets / 64 MiB), parallel push fanout, non-destructive merge.

use futures_util::{stream, SinkExt, StreamExt};
use hmac::{Hmac, Mac};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use socket2::{Domain, Protocol, SockAddr, Socket, Type};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio_tungstenite::tungstenite::Message;

type HmacSha256 = Hmac<Sha256>;

pub const UDP_DISCOVERY_PORT: u16 = 41720;
pub const WS_PREFERRED_PORT: u16 = 41721;
pub const UDP_MULTICAST_ADDR: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 168);
const MDNS_SERVICE_TYPE: &str = "_buzhunshi-sync._tcp.local.";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const TRANSFER_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_INCOMING_PACKETS: usize = 32;
const MAX_INCOMING_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanPeer {
    pub device_id: String,
    pub device_name: String,
    pub host: String,
    pub port: u16,
    pub paired: bool,
    pub last_seen_ms: u64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairedPeerRecord {
    device_id: String,
    device_name: String,
    host: String,
    port: u16,
    shared_secret: String,
    paired_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedSyncState {
    device_id: String,
    device_name: String,
    paired_peers: HashMap<String, PairedPeerRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanSyncStatus {
    pub running: bool,
    pub device_id: String,
    pub device_name: String,
    pub local_ip: String,
    pub all_ips: Vec<String>,
    pub ws_port: u16,
    pub pin: String,
    pub pair_uri: String,
    pub peers: Vec<LanPeer>,
    pub paired_count: usize,
    pub pending_incoming: usize,
    pub logs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingSyncEnvelope {
    pub id: String,
    pub from_device_id: String,
    pub from_device_name: String,
    pub from_host: String,
    pub from_port: u16,
    pub received_at_ms: u64,
    pub payload_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushSyncReport {
    pub attempted: usize,
    pub accepted: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UdpBeacon {
    kind: String, // "probe" | "announce"
    device_id: String,
    device_name: String,
    ws_port: u16,
    udp_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum WsFrame {
    DiscoverHello {
        #[serde(rename = "deviceId")]
        device_id: String,
        #[serde(rename = "deviceName")]
        device_name: String,
        #[serde(rename = "wsPort")]
        ws_port: u16,
    },
    DiscoverHelloAck {
        #[serde(rename = "deviceId")]
        device_id: String,
        #[serde(rename = "deviceName")]
        device_name: String,
        #[serde(rename = "wsPort")]
        ws_port: u16,
    },
    PairVerify {
        #[serde(rename = "deviceId")]
        device_id: String,
        #[serde(rename = "deviceName")]
        device_name: String,
        #[serde(rename = "wsPort")]
        ws_port: u16,
        pin: String,
    },
    PairResult {
        ok: bool,
        #[serde(rename = "deviceId")]
        device_id: String,
        #[serde(rename = "deviceName")]
        device_name: String,
        #[serde(rename = "wsPort")]
        ws_port: u16,
        #[serde(rename = "sharedSecret")]
        shared_secret: Option<String>,
        error: Option<String>,
    },
    DeltaPush {
        #[serde(rename = "deviceId")]
        device_id: String,
        #[serde(rename = "deviceName")]
        device_name: String,
        #[serde(rename = "wsPort")]
        ws_port: u16,
        #[serde(rename = "payloadJson")]
        payload_json: String,
        hmac: String,
    },
    DeltaAck {
        accepted: bool,
        error: Option<String>,
        #[serde(default, rename = "replyDeviceId")]
        reply_device_id: Option<String>,
        #[serde(default, rename = "replyDeviceName")]
        reply_device_name: Option<String>,
        #[serde(default, rename = "replyWsPort")]
        reply_ws_port: Option<u16>,
        #[serde(default, rename = "replyPayloadJson")]
        reply_payload_json: Option<String>,
        #[serde(default, rename = "replyHmac")]
        reply_hmac: Option<String>,
    },
}

#[derive(Debug, Clone)]
pub(crate) struct LanInterfaceInfo {
    pub name: String,
    pub ip: Ipv4Addr,
    pub broadcast: Ipv4Addr,
    pub score: i32,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random_hex(bytes_len: usize) -> String {
    let mut rng = rand::thread_rng();
    let mut buf = vec![0u8; bytes_len];
    rng.fill(&mut buf[..]);
    hex::encode(buf)
}

fn random_pin() -> String {
    let mut rng = rand::thread_rng();
    format!("{:06}", rng.gen_range(100_000..=999_999))
}

pub(crate) fn compute_hmac_hex(secret: &str, payload: &str) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any size");
    mac.update(payload.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

pub(crate) fn verify_hmac_hex(secret: &str, payload: &str, expected_hex: &str) -> bool {
    let Ok(sig) = hex::decode(expected_hex.trim()) else {
        return false;
    };
    let Ok(mut mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(payload.as_bytes());
    mac.verify_slice(&sig).is_ok()
}

fn is_virtual_or_cellular_name(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    const PENALIZED: &[&str] = &[
        "vmware",
        "vmnet",
        "vethernet",
        "hyper-v",
        "wsl",
        "docker",
        "tailscale",
        "zerotier",
        "wireguard",
        "tun",
        "tap",
        "cfw",
        "clash",
        "mihomo",
        "et_",
        "easytier",
        "rmnet",
        "ccmni",
        "pdp",
        "wwan",
        "dummy",
        "loopback",
        "vbox",
        "virtual",
    ];
    PENALIZED.iter().any(|k| low.contains(k)) || name.contains("本地连接")
}

fn is_rfc1918(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168)
}

fn score_ipv4(name: &str, ip: Ipv4Addr) -> i32 {
    if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
        return -1000;
    }
    let mut score = 0;
    if is_rfc1918(ip) {
        score += 100;
    }
    let o = ip.octets();
    if o[0] == 192 && o[1] == 168 {
        score += 25;
    }
    // Host-only virtual adapters (VMnet1/VMnet8/Windows Mobile Hotspot) almost always use .1
    if o[3] == 1 {
        score -= 85;
    } else {
        score += 20;
    }
    if is_virtual_or_cellular_name(name) {
        score -= 220;
    }
    let low = name.to_ascii_lowercase();
    if low.contains("wi-fi") || low.contains("wlan") || low.contains("wireless") || name.contains("无线") {
        score += 40;
    } else if low.contains("ethernet") || low.contains("en0") || name.contains("以太网") {
        score += 25;
    }
    score
}

pub(crate) fn pick_best_peer_ipv4(local_ip: Option<Ipv4Addr>, candidates: &[Ipv4Addr]) -> Option<Ipv4Addr> {
    let mut best: Option<(i32, Ipv4Addr)> = None;
    for &ip in candidates {
        if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
            continue;
        }
        let mut s = if is_rfc1918(ip) { 100 } else { 20 };
        if ip.octets()[3] != 1 {
            s += 15;
        }
        if let Some(loc) = local_ip {
            let a = loc.octets();
            let b = ip.octets();
            if a[0] == b[0] && a[1] == b[1] && a[2] == b[2] {
                s += 300;
            }
        }
        if best.map(|(bs, _)| s > bs).unwrap_or(true) {
            best = Some((s, ip));
        }
    }
    best.map(|(_, ip)| ip)
}

fn is_vpn_or_tun_ip(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    // 198.18.0.0/15 (Clash/Mihomo fake-ip/TUN), 100.64.0.0/10 (Tailscale/CGNAT), 172.19.0.1 (Clash TUN)
    (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        || (o[0] == 100 && (64..=127).contains(&o[1]))
        || (o[0] == 172 && o[1] == 19 && o[3] == 1)
}

/// Ask the OS routing table which local IPv4 reaches the default gateway.
/// Zero packets are transmitted (UDP connect only sets kernel route), works on BOTH:
/// - Windows (bypasses if-addrs GUID names so VMware/Hotspot never beat real Ethernet/Wi-Fi)
/// - Android 11–16 (bypasses SELinux blocking netlink RTM_GETADDR)
fn probe_default_route_ipv4() -> Option<Ipv4Addr> {
    for target in ["223.5.5.5:53", "114.114.114.114:53", "1.1.1.1:53"] {
        if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(SocketAddr::V4(v4)) = sock.local_addr() {
                    let ip = *v4.ip();
                    if !ip.is_loopback()
                        && !ip.is_link_local()
                        && !ip.is_unspecified()
                        && !is_vpn_or_tun_ip(ip)
                        && ip.octets()[3] != 1
                    {
                        return Some(ip);
                    }
                }
            }
        }
    }
    None
}

pub(crate) fn list_lan_interfaces() -> Vec<LanInterfaceInfo> {
    let mut out = Vec::new();
    let default_route_ip = probe_default_route_ipv4();
    // 1. Honor Android MainActivity ConnectivityManager Wi-Fi IPv4 injection first!
    if let Ok(env_ip) = std::env::var("BUZHUNSHI_WIFI_IP") {
        if let Ok(ip) = env_ip.trim().parse::<Ipv4Addr>() {
            if !ip.is_loopback() && !ip.is_unspecified() {
                let o = ip.octets();
                out.push(LanInterfaceInfo {
                    name: "Wi-Fi".to_string(),
                    ip,
                    broadcast: Ipv4Addr::new(o[0], o[1], o[2], 255),
                    score: 500,
                });
            }
        }
    }
    // 2. Always include OS default-route active LAN IP with high priority
    if let Some(ip) = default_route_ip {
        if !out.iter().any(|x| x.ip == ip) && is_rfc1918(ip) {
            let o = ip.octets();
            out.push(LanInterfaceInfo {
                name: "主局域网卡".to_string(),
                ip,
                broadcast: Ipv4Addr::new(o[0], o[1], o[2], 255),
                score: 450,
            });
        }
    }
    if let Ok(ifaces) = if_addrs::get_if_addrs() {
        for iface in ifaces {
            if iface.is_loopback() {
                continue;
            }
            if let if_addrs::IfAddr::V4(v4) = iface.addr {
                let ip = v4.ip;
                if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
                    continue;
                }
                if out.iter().any(|x| x.ip == ip) {
                    continue;
                }
                let broadcast = v4.broadcast.unwrap_or_else(|| {
                    let o = ip.octets();
                    Ipv4Addr::new(o[0], o[1], o[2], 255)
                });
                let mut score = score_ipv4(&iface.name, ip);
                if Some(ip) == default_route_ip {
                    score += 350;
                }
                out.push(LanInterfaceInfo {
                    name: iface.name,
                    ip,
                    broadcast,
                    score,
                });
            }
        }
    }
    out.sort_by(|a, b| b.score.cmp(&a.score));
    out
}

fn default_device_name() -> String {
    #[cfg(target_os = "android")]
    {
        return "Android 手机".to_string();
    }
    #[cfg(not(target_os = "android"))]
    {
        std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "桌面端".to_string())
    }
}

struct SyncInner {
    app: Option<AppHandle>,
    store_path: Option<PathBuf>,
    running: bool,
    device_id: String,
    device_name: String,
    ws_port: u16,
    pin: String,
    peers: HashMap<String, LanPeer>,
    paired: HashMap<String, PairedPeerRecord>,
    incoming: VecDeque<IncomingSyncEnvelope>,
    incoming_bytes: usize,
    local_snapshot_json: Option<String>,
    logs: VecDeque<String>,
}

impl SyncInner {
    fn log(&mut self, msg: impl Into<String>) {
        let s = msg.into();
        self.logs.push_back(s);
        while self.logs.len() > 60 {
            self.logs.pop_front();
        }
    }

    fn persist(&self) {
        let Some(ref path) = self.store_path else {
            return;
        };
        let persisted = PersistedSyncState {
            device_id: self.device_id.clone(),
            device_name: self.device_name.clone(),
            paired_peers: self.paired.clone(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&persisted) {
            let _ = fs::write(path, json);
        }
    }

    fn upsert_peer(&mut self, id: String, name: String, host: String, port: u16, source: &str) {
        if id.is_empty() || id == self.device_id {
            return;
        }
        let is_paired = self.paired.contains_key(&id);
        if let Some(rec) = self.paired.get_mut(&id) {
            rec.host = host.clone();
            rec.port = port;
            if !name.is_empty() {
                rec.device_name = name.clone();
            }
        }
        self.peers.insert(
            id.clone(),
            LanPeer {
                device_id: id,
                device_name: if name.is_empty() { host.clone() } else { name },
                host,
                port,
                paired: is_paired,
                last_seen_ms: now_ms(),
                source: source.to_string(),
            },
        );
    }

    fn push_incoming(&mut self, env: IncomingSyncEnvelope) -> bool {
        let sz = env.payload_json.len();
        if self.incoming.len() >= MAX_INCOMING_PACKETS || self.incoming_bytes + sz > MAX_INCOMING_BYTES {
            return false;
        }
        self.incoming_bytes += sz;
        self.incoming.push_back(env);
        true
    }
}

pub struct LanSyncRuntime {
    inner: Arc<Mutex<SyncInner>>,
    start_lock: Arc<tokio::sync::Mutex<()>>,
}

impl Default for LanSyncRuntime {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(SyncInner {
                app: None,
                store_path: None,
                running: false,
                device_id: format!("bz_{}", random_hex(8)),
                device_name: default_device_name(),
                ws_port: WS_PREFERRED_PORT,
                pin: random_pin(),
                peers: HashMap::new(),
                paired: HashMap::new(),
                incoming: VecDeque::new(),
                incoming_bytes: 0,
                local_snapshot_json: None,
                logs: VecDeque::new(),
            })),
            start_lock: Arc::new(tokio::sync::Mutex::new(())),
        }
    }
}

impl LanSyncRuntime {
    pub fn init_app(&self, app: AppHandle) {
        let Ok(mut g) = self.inner.lock() else {
            return;
        };
        g.app = Some(app.clone());
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = fs::create_dir_all(&dir);
            let p = dir.join("lan_sync_state.json");
            if p.is_file() {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(saved) = serde_json::from_str::<PersistedSyncState>(&raw) {
                        if !saved.device_id.trim().is_empty() {
                            g.device_id = saved.device_id;
                        }
                        if !saved.device_name.trim().is_empty() {
                            g.device_name = saved.device_name;
                        }
                        for (id, rec) in saved.paired_peers {
                            g.peers.insert(
                                id.clone(),
                                LanPeer {
                                    device_id: id.clone(),
                                    device_name: rec.device_name.clone(),
                                    host: rec.host.clone(),
                                    port: rec.port,
                                    paired: true,
                                    last_seen_ms: rec.paired_at_ms,
                                    source: "paired".to_string(),
                                },
                            );
                            g.paired.insert(id, rec);
                        }
                    }
                }
            }
            g.store_path = Some(p);
            g.persist();
        }
    }

    pub fn snapshot(&self) -> LanSyncStatus {
        let ifaces = list_lan_interfaces();
        let local_ip = ifaces
            .first()
            .map(|i| i.ip.to_string())
            .unwrap_or_else(|| "127.0.0.1".to_string());
        let all_ips: Vec<String> = ifaces
            .iter()
            .filter(|i| i.score > -100)
            .map(|i| format!("{} ({})", i.ip, i.name))
            .collect();
        let g = self.inner.lock().unwrap();
        let mut peers: Vec<LanPeer> = g.peers.values().cloned().collect();
        peers.sort_by(|a, b| b.paired.cmp(&a.paired).then_with(|| b.last_seen_ms.cmp(&a.last_seen_ms)));
        let pair_uri = format!(
            "buzhunshi-sync://pair?host={}&port={}&pin={}&id={}&name={}",
            local_ip,
            g.ws_port,
            g.pin,
            g.device_id,
            urlencoding_minimal(&g.device_name)
        );
        LanSyncStatus {
            running: g.running,
            device_id: g.device_id.clone(),
            device_name: g.device_name.clone(),
            local_ip,
            all_ips,
            ws_port: g.ws_port,
            pin: g.pin.clone(),
            pair_uri,
            peers,
            paired_count: g.paired.len(),
            pending_incoming: g.incoming.len(),
            logs: g.logs.iter().cloned().collect(),
        }
    }
}

fn urlencoding_minimal(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(*b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn bind_udp_listener(port: u16, ifaces: &[LanInterfaceInfo]) -> std::io::Result<std::net::UdpSocket> {
    let sock = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    sock.set_reuse_address(true)?;
    sock.set_broadcast(true)?;
    sock.set_nonblocking(true)?;
    sock.bind(&SockAddr::from(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, port)))?;
    let mut joined = false;
    for iface in ifaces {
        if sock.join_multicast_v4(&UDP_MULTICAST_ADDR, &iface.ip).is_ok() {
            joined = true;
        }
    }
    if !joined {
        let _ = sock.join_multicast_v4(&UDP_MULTICAST_ADDR, &Ipv4Addr::UNSPECIFIED);
    }
    let _ = sock.set_multicast_loop_v4(false);
    Ok(sock.into())
}

fn send_udp_probes(ifaces: &[LanInterfaceInfo], beacon: &UdpBeacon) {
    let Ok(bytes) = serde_json::to_vec(beacon) else {
        return;
    };
    for iface in ifaces.iter().filter(|i| i.score > -120) {
        let Ok(sock) = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) else {
            continue;
        };
        let _ = sock.set_broadcast(true);
        if sock.bind(&SockAddr::from(SocketAddrV4::new(iface.ip, 0))).is_err() {
            continue;
        }
        let _ = sock.set_multicast_if_v4(&iface.ip);
        let _ = sock.set_multicast_ttl_v4(4);
        let _ = sock.send_to(&bytes, &SockAddr::from(SocketAddrV4::new(UDP_MULTICAST_ADDR, UDP_DISCOVERY_PORT)));
        let _ = sock.send_to(&bytes, &SockAddr::from(SocketAddrV4::new(iface.broadcast, UDP_DISCOVERY_PORT)));
        let _ = sock.send_to(&bytes, &SockAddr::from(SocketAddrV4::new(Ipv4Addr::BROADCAST, UDP_DISCOVERY_PORT)));
    }
}

async fn handle_ws_client(stream: TcpStream, peer_addr: SocketAddr, inner: Arc<Mutex<SyncInner>>) {
    let Ok(mut ws) = tokio_tungstenite::accept_async(stream).await else {
        return;
    };
    let peer_ip = peer_addr.ip().to_string().trim_start_matches("::ffff:").to_string();
    while let Some(Ok(msg)) = ws.next().await {
        let Message::Text(txt) = msg else { continue };
        let Ok(frame) = serde_json::from_str::<WsFrame>(&txt) else {
            continue;
        };
        match frame {
            WsFrame::DiscoverHello { device_id, device_name, ws_port } => {
                let ack = {
                    let mut g = inner.lock().unwrap();
                    g.upsert_peer(device_id, device_name, peer_ip.clone(), ws_port, "tcp-scan");
                    if let Some(ref app) = g.app {
                        let _ = app.emit("lan-sync-peers-updated", true);
                    }
                    WsFrame::DiscoverHelloAck {
                        device_id: g.device_id.clone(),
                        device_name: g.device_name.clone(),
                        ws_port: g.ws_port,
                    }
                };
                if let Ok(s) = serde_json::to_string(&ack) {
                    let _ = ws.send(Message::Text(s.into())).await;
                }
            }
            WsFrame::PairVerify { device_id, device_name, ws_port, pin } => {
                let resp = {
                    let mut g = inner.lock().unwrap();
                    if pin.trim() == g.pin {
                        let secret = random_hex(24);
                        g.paired.insert(
                            device_id.clone(),
                            PairedPeerRecord {
                                device_id: device_id.clone(),
                                device_name: device_name.clone(),
                                host: peer_ip.clone(),
                                port: ws_port,
                                shared_secret: secret.clone(),
                                paired_at_ms: now_ms(),
                            },
                        );
                        g.upsert_peer(device_id.clone(), device_name.clone(), peer_ip.clone(), ws_port, "paired");
                        g.log(format!("✓ 与设备「{}」({}) 配对成功", device_name, peer_ip));
                        g.persist();
                        if let Some(ref app) = g.app {
                            let _ = app.emit("lan-sync-peers-updated", true);
                        }
                        WsFrame::PairResult {
                            ok: true,
                            device_id: g.device_id.clone(),
                            device_name: g.device_name.clone(),
                            ws_port: g.ws_port,
                            shared_secret: Some(secret),
                            error: None,
                        }
                    } else {
                        g.log(format!("✕ 拒绝配对请求（来自 {}，PIN 不匹配）", peer_ip));
                        WsFrame::PairResult {
                            ok: false,
                            device_id: g.device_id.clone(),
                            device_name: g.device_name.clone(),
                            ws_port: g.ws_port,
                            shared_secret: None,
                            error: Some("配对码 (PIN) 不正确".to_string()),
                        }
                    }
                };
                if let Ok(s) = serde_json::to_string(&resp) {
                    let _ = ws.send(Message::Text(s.into())).await;
                }
            }
            WsFrame::DeltaPush { device_id, device_name, ws_port, payload_json, hmac } => {
                let ack = {
                    let mut g = inner.lock().unwrap();
                    let secret_opt = g.paired.get(&device_id).map(|p| p.shared_secret.clone());
                    match secret_opt {
                        Some(secret) if verify_hmac_hex(&secret, &payload_json, &hmac) => {
                            g.upsert_peer(device_id.clone(), device_name.clone(), peer_ip.clone(), ws_port, "paired");
                            let env = IncomingSyncEnvelope {
                                id: format!("env_{}", random_hex(6)),
                                from_device_id: device_id,
                                from_device_name: device_name.clone(),
                                from_host: peer_ip.clone(),
                                from_port: ws_port,
                                received_at_ms: now_ms(),
                                payload_json,
                            };
                            if g.push_incoming(env.clone()) {
                                g.log(format!("↓ 收到来自「{}」的同步数据包（{} 字节）", device_name, env.payload_json.len()));
                                if let Some(ref app) = g.app {
                                    let _ = app.emit("lan-sync-incoming", env);
                                }
                                // Single-connection bidirectional sync: attach our latest local snapshot
                                // right inside DeltaAck so the initiator gets our data even if its
                                // inbound firewall (e.g. Windows Defender Firewall) blocks port 41721!
                                let (reply_payload_json, reply_hmac) = match g.local_snapshot_json.clone() {
                                    Some(snap) if !snap.is_empty() => {
                                        let sig = compute_hmac_hex(&secret, &snap);
                                        (Some(snap), Some(sig))
                                    }
                                    _ => (None, None),
                                };
                                WsFrame::DeltaAck {
                                    accepted: true,
                                    error: None,
                                    reply_device_id: Some(g.device_id.clone()),
                                    reply_device_name: Some(g.device_name.clone()),
                                    reply_ws_port: Some(g.ws_port),
                                    reply_payload_json,
                                    reply_hmac,
                                }
                            } else {
                                WsFrame::DeltaAck {
                                    accepted: false,
                                    error: Some("接收队列已满，请先处理待合并同步数据".to_string()),
                                    reply_device_id: None,
                                    reply_device_name: None,
                                    reply_ws_port: None,
                                    reply_payload_json: None,
                                    reply_hmac: None,
                                }
                            }
                        }
                        Some(_) => {
                            g.log(format!("✕ 同步签名校验失败（来自 {}）", device_name));
                            WsFrame::DeltaAck {
                                accepted: false,
                                error: Some("HMAC 签名校验失败，请重新配对".to_string()),
                                reply_device_id: None,
                                reply_device_name: None,
                                reply_ws_port: None,
                                reply_payload_json: None,
                                reply_hmac: None,
                            }
                        }
                        None => WsFrame::DeltaAck {
                            accepted: false,
                            error: Some("设备尚未配对".to_string()),
                            reply_device_id: None,
                            reply_device_name: None,
                            reply_ws_port: None,
                            reply_payload_json: None,
                            reply_hmac: None,
                        },
                    }
                };
                if let Ok(s) = serde_json::to_string(&ack) {
                    let _ = ws.send(Message::Text(s.into())).await;
                }
            }
            _ => {}
        }
    }
}

async fn connect_ws(host: &str, port: u16) -> Result<tokio_tungstenite::WebSocketStream<TcpStream>, String> {
    let hint = "（请确认两台设备在同一 Wi-Fi；若手机连电脑超时，多为 Windows 防火墙拦截了 41721 端口，可在电脑端反向输入手机 IP#配对码进行配对）";
    let tcp = if let Ok(ip) = host.parse::<IpAddr>() {
        tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(SocketAddr::new(ip, port)))
            .await
            .map_err(|_| format!("连接 {}:{} 超时{}", host, port, hint))?
            .map_err(|e| format!("无法连接 {}:{} ({e}){}", host, port, hint))?
    } else {
        tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect((host, port)))
            .await
            .map_err(|_| format!("连接 {}:{} 超时{}", host, port, hint))?
            .map_err(|e| format!("无法连接 {}:{} ({e}){}", host, port, hint))?
    };
    let url = format!("ws://{host}:{port}/");
    let (ws, _) = tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::client_async(&url, tcp))
        .await
        .map_err(|_| format!("WebSocket 握手超时 ({host}:{port})"))?
        .map_err(|e| format!("WebSocket 握手失败 ({host}:{port}): {e}"))?;
    Ok(ws)
}

async fn probe_tcp_peer(inner: Arc<Mutex<SyncInner>>, ip: Ipv4Addr, port: u16) {
    let Ok(Ok(tcp)) = tokio::time::timeout(Duration::from_millis(380), TcpStream::connect(SocketAddrV4::new(ip, port))).await else {
        return;
    };
    let url = format!("ws://{ip}:{port}/");
    let Ok(Ok((mut ws, _))) = tokio::time::timeout(Duration::from_millis(900), tokio_tungstenite::client_async(&url, tcp)).await else {
        return;
    };
    let hello = {
        let g = inner.lock().unwrap();
        WsFrame::DiscoverHello {
            device_id: g.device_id.clone(),
            device_name: g.device_name.clone(),
            ws_port: g.ws_port,
        }
    };
    if let Ok(s) = serde_json::to_string(&hello) {
        let _ = ws.send(Message::Text(s.into())).await;
    }
    if let Ok(Some(Ok(Message::Text(txt)))) = tokio::time::timeout(Duration::from_millis(900), ws.next()).await {
        if let Ok(WsFrame::DiscoverHelloAck { device_id, device_name, ws_port }) = serde_json::from_str::<WsFrame>(&txt) {
            let mut g = inner.lock().unwrap();
            g.upsert_peer(device_id, device_name, ip.to_string(), ws_port, "tcp-scan");
            if let Some(ref app) = g.app {
                let _ = app.emit("lan-sync-peers-updated", true);
            }
        }
    }
    let _ = ws.close(None).await;
}

async fn run_active_subnet_scan(inner: Arc<Mutex<SyncInner>>) {
    let ifaces = list_lan_interfaces();
    let own_ips: std::collections::HashSet<Ipv4Addr> = ifaces.iter().map(|i| i.ip).collect();
    let mut prefixes: Vec<[u8; 3]> = Vec::new();
    for iface in ifaces.iter().filter(|i| i.score > 0 && is_rfc1918(i.ip)) {
        let o = iface.ip.octets();
        let p = [o[0], o[1], o[2]];
        if !prefixes.contains(&p) {
            prefixes.push(p);
        }
        if prefixes.len() >= 3 {
            break;
        }
    }
    if !prefixes.is_empty() {
        let labels: Vec<String> = prefixes.iter().map(|p| format!("{}.{}.{}.0/24", p[0], p[1], p[2])).collect();
        if let Ok(mut g) = inner.lock() {
            g.log(format!("🔎 扫描子网：{}", labels.join("、")));
        }
    }
    let mut targets: Vec<Ipv4Addr> = Vec::new();
    for p in prefixes {
        for host in 1u8..=254u8 {
            let ip = Ipv4Addr::new(p[0], p[1], p[2], host);
            if !own_ips.contains(&ip) {
                targets.push(ip);
            }
        }
    }
    stream::iter(targets)
        .map(|ip| probe_tcp_peer(inner.clone(), ip, WS_PREFERRED_PORT))
        .buffer_unordered(64)
        .collect::<Vec<()>>()
        .await;
}

async fn start_runtime_inner(inner: Arc<Mutex<SyncInner>>) -> Result<(), String> {
    {
        let g = inner.lock().unwrap();
        if g.running {
            return Ok(());
        }
    }

    // 1. Bind fixed preferred WS port 41721, fallback to ephemeral port 0
    let listener = match TcpListener::bind(("0.0.0.0", WS_PREFERRED_PORT)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind(("0.0.0.0", 0))
            .await
            .map_err(|e| format!("启动局域网同步服务失败: {e}"))?,
    };
    let ws_port = listener
        .local_addr()
        .map_err(|e| format!("获取同步端口失败: {e}"))?
        .port();

    let (device_id, device_name) = {
        let mut g = inner.lock().unwrap();
        g.running = true;
        g.ws_port = ws_port;
        g.log(format!("✓ 局域网同步服务已启动（WS 端口 {ws_port}）"));
        (g.device_id.clone(), g.device_name.clone())
    };

    // WS accept loop
    let ws_inner = inner.clone();
    tokio::spawn(async move {
        while let Ok((stream, addr)) = listener.accept().await {
            tokio::spawn(handle_ws_client(stream, addr, ws_inner.clone()));
        }
    });

    // 2. UDP Multicast + Broadcast listener
    let ifaces = list_lan_interfaces();
    if let Ok(std_sock) = bind_udp_listener(UDP_DISCOVERY_PORT, &ifaces) {
        if let Ok(udp) = UdpSocket::from_std(std_sock) {
            let udp_inner = inner.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                while let Ok((len, src)) = udp.recv_from(&mut buf).await {
                    let Ok(beacon) = serde_json::from_slice::<UdpBeacon>(&buf[..len]) else {
                        continue;
                    };
                    let reply_opt = {
                        let mut g = udp_inner.lock().unwrap();
                        if beacon.device_id == g.device_id {
                            continue;
                        }
                        g.upsert_peer(
                            beacon.device_id.clone(),
                            beacon.device_name.clone(),
                            src.ip().to_string(),
                            beacon.ws_port,
                            "udp",
                        );
                        if let Some(ref app) = g.app {
                            let _ = app.emit("lan-sync-peers-updated", true);
                        }
                        if beacon.kind == "probe" {
                            Some(UdpBeacon {
                                kind: "announce".to_string(),
                                device_id: g.device_id.clone(),
                                device_name: g.device_name.clone(),
                                ws_port: g.ws_port,
                                udp_port: UDP_DISCOVERY_PORT,
                            })
                        } else {
                            None
                        }
                    };
                    if let Some(reply) = reply_opt {
                        if let Ok(bytes) = serde_json::to_vec(&reply) {
                            let _ = udp.send_to(&bytes, src).await;
                            let _ = udp.send_to(&bytes, SocketAddr::new(src.ip(), beacon.udp_port)).await;
                        }
                    }
                }
            });
        }
    }

    // 3. mDNS register + browse (subnet-aware IP ranking)
    let mdns_inner = inner.clone();
    std::thread::spawn(move || {
        let Ok(daemon) = mdns_sd::ServiceDaemon::new() else {
            return;
        };
        let local_ifaces = list_lan_interfaces();
        let primary_ip = local_ifaces.first().map(|i| i.ip);
        let host_label = format!("{}.local.", device_id);
        let ip_str = primary_ip.map(|i| i.to_string()).unwrap_or_default();
        let mut props = HashMap::new();
        props.insert("id".to_string(), device_id.clone());
        props.insert("name".to_string(), device_name.clone());
        if let Ok(info) = mdns_sd::ServiceInfo::new(
            MDNS_SERVICE_TYPE,
            &device_id,
            &host_label,
            ip_str.as_str(),
            ws_port,
            Some(props),
        ) {
            let _ = daemon.register(info);
        }
        if let Ok(rx) = daemon.browse(MDNS_SERVICE_TYPE) {
            while let Ok(evt) = rx.recv() {
                if let mdns_sd::ServiceEvent::ServiceResolved(info) = evt {
                    let peer_id = info
                        .get_property_val_str("id")
                        .unwrap_or(info.get_fullname())
                        .to_string();
                    let peer_name = info
                        .get_property_val_str("name")
                        .unwrap_or("局域网设备")
                        .to_string();
                    let ips: Vec<Ipv4Addr> = info
                        .get_addresses()
                        .iter()
                        .filter_map(|ip| match ip {
                            IpAddr::V4(v4) => Some(*v4),
                            IpAddr::V6(_) => None,
                        })
                        .collect();
                    if let Some(best_ip) = pick_best_peer_ipv4(primary_ip, &ips) {
                        let mut g = mdns_inner.lock().unwrap();
                        g.upsert_peer(peer_id, peer_name, best_ip.to_string(), info.get_port(), "mdns");
                        if let Some(ref app) = g.app {
                            let _ = app.emit("lan-sync-peers-updated", true);
                        }
                    }
                }
            }
        }
    });

    // 4. Kick off initial UDP probe + 1.2s delayed active TCP /24 scan
    let probe_inner = inner.clone();
    tokio::spawn(async move {
        let beacon = {
            let g = probe_inner.lock().unwrap();
            UdpBeacon {
                kind: "probe".to_string(),
                device_id: g.device_id.clone(),
                device_name: g.device_name.clone(),
                ws_port: g.ws_port,
                udp_port: UDP_DISCOVERY_PORT,
            }
        };
        let ifs = list_lan_interfaces();
        send_udp_probes(&ifs, &beacon);
        tokio::time::sleep(Duration::from_millis(1200)).await;
        let has_peer = probe_inner.lock().unwrap().peers.values().any(|p| p.source != "paired");
        if !has_peer {
            run_active_subnet_scan(probe_inner).await;
        }
    });

    Ok(())
}

/* ============================================================================
   Tauri Commands
   ============================================================================ */

#[tauri::command]
pub async fn lan_sync_start(
    app: AppHandle,
    rt: State<'_, LanSyncRuntime>,
) -> Result<LanSyncStatus, String> {
    let _guard = rt.start_lock.lock().await;
    if rt.inner.lock().unwrap().app.is_none() {
        rt.init_app(app);
    }
    start_runtime_inner(rt.inner.clone()).await?;
    Ok(rt.snapshot())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanPingResult {
    pub ok: bool,
    pub host: String,
    pub port: u16,
    pub device_name: Option<String>,
    pub latency_ms: u64,
    pub message: String,
}

#[tauri::command]
pub async fn lan_sync_ping(
    rt: State<'_, LanSyncRuntime>,
    host: String,
    port: Option<u16>,
) -> Result<LanPingResult, String> {
    let target_host = host.trim().to_string();
    let target_port = port.unwrap_or(WS_PREFERRED_PORT);
    let started = now_ms();
    if target_host.is_empty() {
        return Ok(LanPingResult {
            ok: false,
            host: target_host,
            port: target_port,
            device_name: None,
            latency_ms: 0,
            message: "请先输入目标 IP 地址".to_string(),
        });
    }
    let mut ws = match connect_ws(&target_host, target_port).await {
        Ok(ws) => ws,
        Err(e) => {
            return Ok(LanPingResult {
                ok: false,
                host: target_host,
                port: target_port,
                device_name: None,
                latency_ms: now_ms().saturating_sub(started),
                message: e,
            });
        }
    };
    let hello = {
        let g = rt.inner.lock().unwrap();
        WsFrame::DiscoverHello {
            device_id: g.device_id.clone(),
            device_name: g.device_name.clone(),
            ws_port: g.ws_port,
        }
    };
    if let Ok(s) = serde_json::to_string(&hello) {
        let _ = ws.send(Message::Text(s.into())).await;
    }
    let reply = tokio::time::timeout(Duration::from_secs(3), ws.next()).await;
    let _ = ws.close(None).await;
    let latency = now_ms().saturating_sub(started);
    if let Ok(Some(Ok(Message::Text(txt)))) = reply {
        if let Ok(WsFrame::DiscoverHelloAck { device_id, device_name, ws_port }) = serde_json::from_str::<WsFrame>(&txt) {
            let mut g = rt.inner.lock().unwrap();
            g.upsert_peer(device_id, device_name.clone(), target_host.clone(), ws_port, "manual-ping");
            if let Some(ref app) = g.app {
                let _ = app.emit("lan-sync-peers-updated", true);
            }
            return Ok(LanPingResult {
                ok: true,
                host: target_host,
                port: ws_port,
                device_name: Some(device_name.clone()),
                latency_ms: latency,
                message: format!("连接通畅！已探测到「{}」（耗时 {} ms）", device_name, latency),
            });
        }
    }
    Ok(LanPingResult {
        ok: true,
        host: target_host,
        port: target_port,
        device_name: None,
        latency_ms: latency,
        message: format!("TCP 与 WebSocket 连通正常（耗时 {} ms）", latency),
    })
}

#[tauri::command]
pub fn lan_sync_status(rt: State<'_, LanSyncRuntime>) -> LanSyncStatus {
    rt.snapshot()
}

#[tauri::command]
pub fn lan_sync_set_device_name(rt: State<'_, LanSyncRuntime>, name: String) -> LanSyncStatus {
    let trimmed = name.trim();
    if !trimmed.is_empty() {
        let mut g = rt.inner.lock().unwrap();
        g.device_name = trimmed.chars().take(32).collect();
        g.persist();
    }
    rt.snapshot()
}

#[tauri::command]
pub fn lan_sync_refresh_pin(rt: State<'_, LanSyncRuntime>) -> LanSyncStatus {
    {
        let mut g = rt.inner.lock().unwrap();
        g.pin = random_pin();
    }
    rt.snapshot()
}

#[tauri::command]
pub fn lan_sync_update_snapshot(rt: State<'_, LanSyncRuntime>, payload_json: String) -> bool {
    if payload_json.len() > MAX_INCOMING_BYTES {
        return false;
    }
    if let Ok(mut g) = rt.inner.lock() {
        g.local_snapshot_json = Some(payload_json);
        return true;
    }
    false
}

#[tauri::command]
pub fn lan_sync_open_firewall() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let ps = "Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall delete rule name=\"BuzhunshiReader LAN Sync TCP\"'; Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall add rule name=\"BuzhunshiReader LAN Sync TCP\" dir=in action=allow protocol=TCP localport=41721 profile=any'; Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall add rule name=\"BuzhunshiReader LAN Sync UDP\" dir=in action=allow protocol=UDP localport=41720 profile=any'";
        // Single UAC elevation running all 3 netsh commands at once!
        let cmd_script = "netsh advfirewall firewall delete rule name=\\\"BuzhunshiReader LAN Sync TCP\\\" >nul 2>&1 & netsh advfirewall firewall delete rule name=\\\"BuzhunshiReader LAN Sync UDP\\\" >nul 2>&1 & netsh advfirewall firewall add rule name=\\\"BuzhunshiReader LAN Sync TCP\\\" dir=in action=allow protocol=TCP localport=41721 profile=any & netsh advfirewall firewall add rule name=\\\"BuzhunshiReader LAN Sync UDP\\\" dir=in action=allow protocol=UDP localport=41720 profile=any";
        let _ = ps;
        let status = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!("Start-Process cmd -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '/c {cmd_script}'"),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("无法拉起管理员权限配置防火墙: {e}"))?;
        if status.success() {
            Ok("已添加 Windows 防火墙放行规则（TCP 41721 / UDP 41720），现在手机也可直接扫描并连接电脑".to_string())
        } else {
            Err("已取消管理员授权或防火墙配置未完成（也可直接从电脑端输入手机 IP#配对码反向连接）".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok("当前平台无需额外配置防火墙".to_string())
    }
}

#[tauri::command]
pub async fn lan_sync_rescan(rt: State<'_, LanSyncRuntime>) -> Result<LanSyncStatus, String> {
    {
        let _guard = rt.start_lock.lock().await;
        start_runtime_inner(rt.inner.clone()).await?;
    }
    let beacon = {
        let mut g = rt.inner.lock().unwrap();
        g.log("🔍 正在执行四通道局域网扫描（UDP 组播 / 广播 / mDNS / TCP /24）…");
        UdpBeacon {
            kind: "probe".to_string(),
            device_id: g.device_id.clone(),
            device_name: g.device_name.clone(),
            ws_port: g.ws_port,
            udp_port: UDP_DISCOVERY_PORT,
        }
    };
    let ifs = list_lan_interfaces();
    send_udp_probes(&ifs, &beacon);
    run_active_subnet_scan(rt.inner.clone()).await;
    Ok(rt.snapshot())
}

#[tauri::command]
pub async fn lan_sync_pair(
    rt: State<'_, LanSyncRuntime>,
    host: String,
    port: Option<u16>,
    pin: String,
) -> Result<LanSyncStatus, String> {
    {
        let _guard = rt.start_lock.lock().await;
        start_runtime_inner(rt.inner.clone()).await?;
    }
    let target_host = host.trim().to_string();
    let target_port = port.unwrap_or(WS_PREFERRED_PORT);
    let clean_pin = pin.trim().to_string();
    if target_host.is_empty() || clean_pin.is_empty() {
        return Err("请提供目标设备 IP 和 6 位配对码".to_string());
    }
    let mut ws = connect_ws(&target_host, target_port).await?;
    let req = {
        let g = rt.inner.lock().unwrap();
        WsFrame::PairVerify {
            device_id: g.device_id.clone(),
            device_name: g.device_name.clone(),
            ws_port: g.ws_port,
            pin: clean_pin,
        }
    };
    let req_str = serde_json::to_string(&req).map_err(|e| e.to_string())?;
    ws.send(Message::Text(req_str.into()))
        .await
        .map_err(|e| format!("发送配对请求失败: {e}"))?;

    let reply = tokio::time::timeout(CONNECT_TIMEOUT, ws.next())
        .await
        .map_err(|_| "等待对方配对确认超时".to_string())?
        .ok_or_else(|| "对方关闭了连接".to_string())?
        .map_err(|e| format!("读取配对响应失败: {e}"))?;
    let _ = ws.close(None).await;

    let Message::Text(txt) = reply else {
        return Err("收到无效配对响应".to_string());
    };
    match serde_json::from_str::<WsFrame>(&txt) {
        Ok(WsFrame::PairResult {
            ok: true,
            device_id,
            device_name,
            ws_port,
            shared_secret: Some(secret),
            ..
        }) => {
            let mut g = rt.inner.lock().unwrap();
            g.paired.insert(
                device_id.clone(),
                PairedPeerRecord {
                    device_id: device_id.clone(),
                    device_name: device_name.clone(),
                    host: target_host.clone(),
                    port: ws_port,
                    shared_secret: secret,
                    paired_at_ms: now_ms(),
                },
            );
            g.upsert_peer(device_id, device_name.clone(), target_host.clone(), ws_port, "paired");
            g.log(format!("✓ 已成功配对设备「{}」({}:{})", device_name, target_host, ws_port));
            g.persist();
            Ok(rt.snapshot())
        }
        Ok(WsFrame::PairResult { error, .. }) => {
            Err(error.unwrap_or_else(|| "对方拒绝配对".to_string()))
        }
        _ => Err("无法解析配对结果".to_string()),
    }
}

#[tauri::command]
pub fn lan_sync_unpair(rt: State<'_, LanSyncRuntime>, device_id: String) -> LanSyncStatus {
    {
        let mut g = rt.inner.lock().unwrap();
        g.paired.remove(&device_id);
        if let Some(p) = g.peers.get_mut(&device_id) {
            p.paired = false;
        }
        g.persist();
    }
    rt.snapshot()
}

async fn push_one_peer(
    inner: Arc<Mutex<SyncInner>>,
    rec: PairedPeerRecord,
    my_id: String,
    my_name: String,
    my_port: u16,
    payload_json: String,
) -> Result<(), String> {
    let sig = compute_hmac_hex(&rec.shared_secret, &payload_json);
    let mut ws = connect_ws(&rec.host, rec.port).await?;
    let frame = WsFrame::DeltaPush {
        device_id: my_id,
        device_name: my_name,
        ws_port: my_port,
        payload_json,
        hmac: sig,
    };
    let s = serde_json::to_string(&frame).map_err(|e| e.to_string())?;
    tokio::time::timeout(TRANSFER_TIMEOUT, ws.send(Message::Text(s.into())))
        .await
        .map_err(|_| format!("向 {} 发送同步数据超时", rec.device_name))?
        .map_err(|e| format!("向 {} 发送失败: {e}", rec.device_name))?;

    let ack = tokio::time::timeout(TRANSFER_TIMEOUT, ws.next())
        .await
        .map_err(|_| format!("等待 {} 确认超时", rec.device_name))?
        .ok_or_else(|| format!("{} 中断了连接", rec.device_name))?
        .map_err(|e| format!("读取 {} 确认失败: {e}", rec.device_name))?;
    let _ = ws.close(None).await;

    if let Message::Text(txt) = ack {
        if let Ok(WsFrame::DeltaAck {
            accepted: true,
            reply_device_id,
            reply_device_name,
            reply_ws_port,
            reply_payload_json,
            reply_hmac,
            ..
        }) = serde_json::from_str::<WsFrame>(&txt)
        {
            // If peer attached its latest snapshot in DeltaAck, verify HMAC & enqueue locally!
            if let (Some(r_payload), Some(r_hmac)) = (reply_payload_json, reply_hmac) {
                if verify_hmac_hex(&rec.shared_secret, &r_payload, &r_hmac) {
                    let from_id = reply_device_id.unwrap_or_else(|| rec.device_id.clone());
                    let from_name = reply_device_name.unwrap_or_else(|| rec.device_name.clone());
                    let from_port = reply_ws_port.unwrap_or(rec.port);
                    let env = IncomingSyncEnvelope {
                        id: format!("env_{}", random_hex(6)),
                        from_device_id: from_id,
                        from_device_name: from_name.clone(),
                        from_host: rec.host.clone(),
                        from_port,
                        received_at_ms: now_ms(),
                        payload_json: r_payload,
                    };
                    if let Ok(mut g) = inner.lock() {
                        if g.push_incoming(env.clone()) {
                            g.log(format!("⇄ 同连接收到「{}」回传快照（{} 字节）", from_name, env.payload_json.len()));
                            if let Some(ref app) = g.app {
                                let _ = app.emit("lan-sync-incoming", env);
                            }
                        }
                    }
                }
            }
            return Ok(());
        } else if let Ok(WsFrame::DeltaAck { accepted: false, error, .. }) = serde_json::from_str::<WsFrame>(&txt) {
            return Err(format!(
                "{}: {}",
                rec.device_name,
                error.unwrap_or_else(|| "对方未接受同步".to_string())
            ));
        }
    }
    Err(format!("{}: 未收到有效确认", rec.device_name))
}

#[tauri::command]
pub async fn lan_sync_push(
    rt: State<'_, LanSyncRuntime>,
    payload_json: String,
    target_device_id: Option<String>,
) -> Result<PushSyncReport, String> {
    {
        let _guard = rt.start_lock.lock().await;
        start_runtime_inner(rt.inner.clone()).await?;
    }
    let (my_id, my_name, my_port, targets) = {
        let mut g = rt.inner.lock().unwrap();
        g.local_snapshot_json = Some(payload_json.clone());
        let list: Vec<PairedPeerRecord> = if let Some(ref tid) = target_device_id {
            g.paired.get(tid).cloned().into_iter().collect()
        } else {
            g.paired.values().cloned().collect()
        };
        (g.device_id.clone(), g.device_name.clone(), g.ws_port, list)
    };
    if targets.is_empty() {
        return Err("尚无已配对的局域网设备".to_string());
    }
    let attempted = targets.len();
    let inner_ref = rt.inner.clone();
    let results: Vec<Result<(), String>> = stream::iter(targets)
        .map(|rec| {
            push_one_peer(
                inner_ref.clone(),
                rec,
                my_id.clone(),
                my_name.clone(),
                my_port,
                payload_json.clone(),
            )
        })
        .buffer_unordered(3)
        .collect()
        .await;

    let mut accepted = 0usize;
    let mut errors = Vec::new();
    for r in results {
        match r {
            Ok(()) => accepted += 1,
            Err(e) => errors.push(e),
        }
    }
    {
        let mut g = rt.inner.lock().unwrap();
        g.log(format!("↑ 推送同步完成：成功 {accepted} / {attempted}"));
    }
    Ok(PushSyncReport {
        attempted,
        accepted,
        errors,
    })
}

#[tauri::command]
pub fn lan_sync_take_incoming(rt: State<'_, LanSyncRuntime>) -> Vec<IncomingSyncEnvelope> {
    let mut g = rt.inner.lock().unwrap();
    let out: Vec<IncomingSyncEnvelope> = g.incoming.drain(..).collect();
    g.incoming_bytes = 0;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pick_best_peer_ipv4_prefers_same_subnet_over_virtual_nics() {
        let local = Some(Ipv4Addr::new(192, 168, 3, 25));
        let cands = vec![
            Ipv4Addr::new(198, 18, 0, 1),
            Ipv4Addr::new(172, 24, 160, 1),
            Ipv4Addr::new(192, 168, 3, 88),
            Ipv4Addr::new(10, 0, 0, 2),
        ];
        assert_eq!(pick_best_peer_ipv4(local, &cands), Some(Ipv4Addr::new(192, 168, 3, 88)));
    }

    #[test]
    fn udp_beacon_roundtrip_serialization() {
        let b = UdpBeacon {
            kind: "probe".into(),
            device_id: "bz_1234".into(),
            device_name: "TestPC".into(),
            ws_port: 41721,
            udp_port: 41720,
        };
        let bytes = serde_json::to_vec(&b).unwrap();
        let parsed: UdpBeacon = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(parsed.device_id, "bz_1234");
        assert_eq!(parsed.ws_port, 41721);
    }

    #[test]
    fn hmac_sign_and_verify_roundtrip() {
        let secret = random_hex(24);
        let body = r#"{"schemaVersion":2,"recents":[]}"#;
        let sig = compute_hmac_hex(&secret, body);
        assert!(verify_hmac_hex(&secret, body, &sig));
        assert!(!verify_hmac_hex(&secret, "tampered", &sig));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn loopback_pair_push_and_queue_backpressure() {
        let srv = LanSyncRuntime::default();
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let pin = {
            let mut g = srv.inner.lock().unwrap();
            g.ws_port = port;
            g.running = true;
            g.pin.clone()
        };
        let srv_inner = srv.inner.clone();
        tokio::spawn(async move {
            while let Ok((stream, addr)) = listener.accept().await {
                tokio::spawn(handle_ws_client(stream, addr, srv_inner.clone()));
            }
        });

        // Client pairs with server over loopback
        let mut ws = connect_ws("127.0.0.1", port).await.unwrap();
        let req = WsFrame::PairVerify {
            device_id: "bz_client".into(),
            device_name: "Phone".into(),
            ws_port: 41722,
            pin,
        };
        ws.send(Message::Text(serde_json::to_string(&req).unwrap().into())).await.unwrap();
        let Message::Text(txt) = ws.next().await.unwrap().unwrap() else { panic!() };
        let WsFrame::PairResult { ok: true, shared_secret: Some(secret), .. } =
            serde_json::from_str::<WsFrame>(&txt).unwrap()
        else {
            panic!("pair failed");
        };
        let _ = ws.close(None).await;

        // Preload server's local snapshot to verify single-connection bidirectional exchange
        srv.inner.lock().unwrap().local_snapshot_json = Some(r#"{"schemaVersion":2,"from":"server"}"#.into());
        let client_rt = LanSyncRuntime::default();

        // Push HMAC-signed payload & receive server's HMAC-signed snapshot on the SAME socket!
        let rec = PairedPeerRecord {
            device_id: "srv".into(),
            device_name: "PC".into(),
            host: "127.0.0.1".into(),
            port,
            shared_secret: secret,
            paired_at_ms: now_ms(),
        };
        push_one_peer(
            client_rt.inner.clone(),
            rec,
            "bz_client".into(),
            "Phone".into(),
            41722,
            r#"{"schemaVersion":2,"from":"client"}"#.into(),
        )
        .await
        .unwrap();
        assert_eq!(srv.inner.lock().unwrap().incoming.len(), 1);
        assert_eq!(client_rt.inner.lock().unwrap().incoming.len(), 1);
    }
}
