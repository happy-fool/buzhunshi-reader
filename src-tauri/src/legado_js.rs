use base64::Engine;
use boa_engine::{
    js_string,
    object::ObjectInitializer,
    property::Attribute,
    Context, JsArgs, JsNativeError, JsObject, JsValue, NativeFunction, Source,
};
use encoding_rs::Encoding;
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{Mutex, OnceLock};
use url::Url;

use crate::legado::{fetch_spec_raw, parse_legado_url_spec, percent_encode_bytes, LegadoSource, ResponseMeta};

static COOKIE_JAR: OnceLock<Mutex<HashMap<String, Vec<(String, String)>>>> = OnceLock::new();
static COOKIE_FILE: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
type CacheEntries = HashMap<(String, String), (String, Option<std::time::Instant>)>;
static JS_CACHE: OnceLock<Mutex<CacheEntries>> = OnceLock::new();
static VARIABLES: OnceLock<Mutex<HashMap<String,String>>> = OnceLock::new();

pub fn init_cookie_store_path(path: PathBuf) {
    let cell = COOKIE_FILE.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = cell.lock() {
        if guard.is_none() {
            if path.is_file() {
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(loaded) = serde_json::from_str::<HashMap<String, Vec<(String, String)>>>(&raw) {
                        if let Ok(mut jar) = cookie_jar().lock() {
                            for (k, v) in loaded {
                                jar.entry(k).or_insert(v);
                            }
                        }
                    }
                }
            }
            *guard = Some(path);
        }
    }
}

fn persist_cookie_jar() {
    let Some(cell) = COOKIE_FILE.get() else { return };
    let path_opt = cell.lock().ok().and_then(|g| g.clone());
    let Some(path) = path_opt else { return };
    if let Ok(jar) = cookie_jar().lock() {
        if let Ok(json) = serde_json::to_string_pretty(&*jar) {
            let _ = fs::write(&path, json);
        }
    }
}

fn cookie_jar() -> &'static Mutex<HashMap<String, Vec<(String, String)>>> {
    COOKIE_JAR.get_or_init(|| Mutex::new(HashMap::new()))
}

fn js_cache() -> &'static Mutex<CacheEntries> {
    JS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn host_key(raw_url: &str) -> String {
    if let Ok(u) = Url::parse(raw_url.trim()) {
        if let Some(h) = u.host_str() {
            return h.to_ascii_lowercase();
        }
    }
    raw_url.trim().to_ascii_lowercase()
}

pub fn set_cookie_for_url(raw_url: &str, cookie_str: &str) {
    let host = host_key(raw_url);
    if host.is_empty() {
        return;
    }
    if let Ok(mut jar) = cookie_jar().lock() {
        let entry = jar.entry(host).or_default();
        for part in cookie_str.split(';') {
            let trimmed = part.trim();
            let Some((k, v)) = trimmed.split_once('=') else {
                continue;
            };
            let key = k.trim();
            if key.is_empty()
                || matches!(
                    key.to_ascii_lowercase().as_str(),
                    "path" | "domain" | "expires" | "max-age" | "samesite" | "secure" | "httponly"
                )
            {
                continue;
            }
            let val = v.trim().to_string();
            if let Some(existing) = entry.iter_mut().find(|(ek, _)| ek == key) {
                existing.1 = val;
            } else {
                entry.push((key.to_string(), val));
            }
        }
    }
    persist_cookie_jar();
}

pub fn get_cookie_header(raw_url: &str) -> Option<String> {
    let host = host_key(raw_url);
    if host.is_empty() {
        return None;
    }
    let Ok(jar) = cookie_jar().lock() else {
        return None;
    };
    let mut merged: Vec<(String, String)> = Vec::new();
    // Match exact host or parent domain (e.g., `ixdzs.tw` matches `www.ixdzs.tw`)
    for (stored_host, pairs) in jar.iter() {
        let clean_stored = stored_host.trim_start_matches('.');
        if clean_stored == host || host.ends_with(&format!(".{clean_stored}")) || clean_stored.ends_with(&format!(".{host}")) {
            for (k, v) in pairs {
                if let Some(ex) = merged.iter_mut().find(|(ek, _)| ek == k) {
                    ex.1 = v.clone();
                } else {
                    merged.push((k.clone(), v.clone()));
                }
            }
        }
    }
    if merged.is_empty() {
        return None;
    }
    Some(
        merged
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; "),
    )
}

pub fn remove_cookie_for_url(raw_url: &str) {
    let host = host_key(raw_url);
    if host.is_empty() {
        return;
    }
    if let Ok(mut jar) = cookie_jar().lock() {
        jar.retain(|stored_host, _| {
            let clean = stored_host.trim_start_matches('.');
            !(clean == host
                || host.ends_with(&format!(".{clean}"))
                || clean.ends_with(&format!(".{host}")))
        });
    }
    persist_cookie_jar();
}

pub fn list_cookie_domains() -> HashMap<String, Vec<String>> {
    let mut out = HashMap::new();
    if let Ok(jar) = cookie_jar().lock() {
        for (host, pairs) in jar.iter() {
            let names: Vec<String> = pairs
                .iter()
                .map(|(k, _)| k.clone())
                .filter(|k| !k.is_empty())
                .collect();
            if !names.is_empty() {
                out.insert(host.trim_start_matches('.').to_string(), names);
            }
        }
    }
    out
}

fn make_response_obj(ctx: &mut Context, body: String, final_url: String, meta: &ResponseMeta) -> JsObject {
    let body_rc = Rc::new(body);
    let url_rc = Rc::new(final_url);

    let b1 = body_rc.clone();
    let u1 = url_rc.clone();

    let body_fn = unsafe {
        NativeFunction::from_closure(move |_this, _args, _ctx| {
            Ok(JsValue::from(js_string!(b1.as_str())))
        })
    };
    let url_fn = unsafe {
        NativeFunction::from_closure(move |_this, _args, _ctx| {
            Ok(JsValue::from(js_string!(u1.as_str())))
        })
    };
    let headers = serde_json::to_string(&meta.headers).unwrap_or_default();
    ObjectInitializer::new(ctx)
        .function(body_fn, js_string!("body"), 0)
        .function(url_fn, js_string!("url"), 0)
        .property(js_string!("__headers"),js_string!(headers.as_str()),Attribute::READONLY)
        .property(js_string!("__code"),i32::from(meta.status),Attribute::READONLY)
        .property(
            js_string!("__legadoBody"),
            js_string!(body_rc.as_str()),
            Attribute::READONLY,
        )
        .property(
            js_string!("__legadoUrl"),
            js_string!(url_rc.as_str()),
            Attribute::READONLY,
        )
        .build()
}

pub struct JsEvalContext {
    pub client: reqwest::Client,
    pub source: LegadoSource,
    pub base_url: String,
    pub key: String,
    pub page: usize,
    pub vars: HashMap<String, String>,
}

pub struct JsEvalOutcome {
    pub text: String,
    pub response_override: Option<(String, String)>,
}

pub fn eval_legado_js(
    script: &str,
    result_str: &str,
    response_pair: Option<(&str, &str, &ResponseMeta)>,
    eval_ctx: &mut JsEvalContext,
) -> Result<JsEvalOutcome, String> {
    let trimmed = script.trim();
    if trimmed.is_empty() {
        return Ok(JsEvalOutcome {
            text: result_str.to_string(),
            response_override: None,
        });
    }

    tokio::task::block_in_place(|| {
        let mut ctx = Context::default();
        let vars_rc = Rc::new(RefCell::new(eval_ctx.vars.clone()));

        // Set `result`
        if let Some((rb, ru, meta)) = response_pair {
            let resp_obj = make_response_obj(&mut ctx, rb.to_string(), ru.to_string(), meta);
            let _ = ctx.register_global_property(
                js_string!("result"),
                resp_obj,
                Attribute::all(),
            );
        } else {
            let _ = ctx.register_global_property(
                js_string!("result"),
                js_string!(result_str),
                Attribute::all(),
            );
        }

        let _ = ctx.register_global_property(
            js_string!("baseUrl"),
            js_string!(eval_ctx.base_url.as_str()),
            Attribute::all(),
        );
        let _ = ctx.register_global_property(
            js_string!("key"),
            js_string!(eval_ctx.key.as_str()),
            Attribute::all(),
        );
        let _ = ctx.register_global_property(
            js_string!("searchKey"),
            js_string!(eval_ctx.key.as_str()),
            Attribute::all(),
        );
        let _ = ctx.register_global_property(
            js_string!("page"),
            eval_ctx.page as i32,
            Attribute::all(),
        );
        let _ = ctx.register_global_property(
            js_string!("searchPage"),
            eval_ctx.page as i32,
            Attribute::all(),
        );

        // `source` object
        let src_url = eval_ctx.source.book_source_url.clone();
        let src_name = eval_ctx.source.book_source_name.clone();
        let src_key_rc = Rc::new(src_url.clone());
        let sk1 = src_key_rc.clone();
        let get_key_fn = unsafe {
            NativeFunction::from_closure(move |_this, _args, _ctx| {
                Ok(JsValue::from(js_string!(sk1.as_str())))
            })
        };
        // Only owned Rust strings are captured here, no Boa GC values.
        let read_key = src_url.clone();
        let write_key = src_url.clone();
        let get_variable = unsafe { NativeFunction::from_closure(move |_,_,_| {
            let map = VARIABLES.get_or_init(Default::default).lock().unwrap();
            let value = map.get(&read_key).map(String::as_str).unwrap_or("");
            Ok(JsValue::from(js_string!(value)))
        }) };
        let set_variable = unsafe { NativeFunction::from_closure(move |_,args,ctx| {
            let arg = args.get_or_undefined(0);
            let val = if arg.is_null() || arg.is_undefined() {String::new()} else {arg.to_string(ctx)?.to_std_string_escaped()};
            let mut map = VARIABLES.get_or_init(Default::default).lock().unwrap();
            if val.is_empty() {map.remove(&write_key);}
            else if val.len() <= 1024*1024 {map.insert(write_key.clone(),val);}
            else {return Err(JsNativeError::range().with_message("source variable exceeds 1 MiB").into());}
            Ok(JsValue::undefined())
        }) };
        let source_obj = ObjectInitializer::new(&mut ctx)
            .property(
                js_string!("bookSourceUrl"),
                js_string!(src_url.as_str()),
                Attribute::all(),
            )
            .property(
                js_string!("key"),
                js_string!(src_url.as_str()),
                Attribute::all(),
            )
            .property(
                js_string!("bookSourceName"),
                js_string!(src_name.as_str()),
                Attribute::all(),
            )
            .function(get_key_fn, js_string!("getKey"), 0)
            .function(get_variable,js_string!("getVariable"),0)
            .function(set_variable,js_string!("setVariable"),1)
            .build();
        let _ = ctx.register_global_property(js_string!("source"), source_obj, Attribute::all());

        // `cookie` object
        let set_cookie_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let u = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let c = args.get_or_undefined(1).to_string(ctx)?.to_std_string_escaped();
            set_cookie_for_url(&u, &c);
            Ok(JsValue::undefined())
        });
        let get_cookie_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let u = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let val = get_cookie_header(&u).unwrap_or_default();
            Ok(JsValue::from(js_string!(val.as_str())))
        });
        let remove_cookie_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let u = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            remove_cookie_for_url(&u);
            Ok(JsValue::undefined())
        });
        let cookie_obj = ObjectInitializer::new(&mut ctx)
            .function(set_cookie_fn, js_string!("setCookie"), 2)
            .function(get_cookie_fn, js_string!("getCookie"), 1)
            .function(remove_cookie_fn, js_string!("removeCookie"), 1)
            .build();
        let _ = ctx.register_global_property(js_string!("cookie"), cookie_obj, Attribute::all());

        // `cache` object
        let scope = src_url.clone();
        let cache_get_fn = unsafe { NativeFunction::from_closure(move |_,args,ctx| {
            let k = (scope.clone(),args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped());
            let mut guard = js_cache().lock().unwrap();
            if let Some((v,deadline)) = guard.get(&k) {
                if !deadline.is_some_and(|d| d <= std::time::Instant::now()) {
                    return Ok(JsValue::from(js_string!(v.as_str())));
                }
                guard.remove(&k);
            }
            Ok(JsValue::null())
        }) };
        let scope = src_url.clone();
        let cache_put_fn = unsafe { NativeFunction::from_closure(move |_,args,ctx| {
            let k = (scope.clone(),args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped());
            let v = args.get_or_undefined(1).to_string(ctx)?.to_std_string_escaped();
            let secs = args.get_or_undefined(2).to_number(ctx)?;
            let now=std::time::Instant::now();
            let deadline = (secs > 0.0).then(||now+std::time::Duration::from_secs_f64(secs.min(31536000.0)));
            let mut guard=js_cache().lock().unwrap();
            if guard.len()>=512 {
                guard.retain(|_,(_,until)|!until.is_some_and(|d| d<=now));
                if guard.len()>=512 && !guard.contains_key(&k) {
                    if let Some(key)=guard.keys().next().cloned(){guard.remove(&key);}
                }
            }
            if v.len() <= 1024*1024 {guard.insert(k,(v,deadline));}
            Ok(JsValue::undefined())
        }) };
        let cache_del_fn = unsafe { NativeFunction::from_closure(move |_,args,ctx| {
            let k = (src_url.clone(),args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped());
            js_cache().lock().unwrap().remove(&k);
            Ok(JsValue::undefined())
        }) };
        let cache_obj = ObjectInitializer::new(&mut ctx)
            .function(cache_get_fn, js_string!("get"), 1)
            .function(cache_put_fn, js_string!("put"), 3)
            .function(cache_del_fn, js_string!("delete"), 1)
            .build();
        let _ = ctx.register_global_property(js_string!("cache"), cache_obj, Attribute::all());

        // `java` object
        let cli1 = eval_ctx.client.clone();
        let src1 = eval_ctx.source.clone();
        let connect_fn = unsafe {
            NativeFunction::from_closure(move |_this, args, ctx| {
                let raw = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
                let spec = parse_legado_url_spec(&raw, &src1.book_source_url, None, 1);
                let res = tokio::runtime::Handle::current()
                    .block_on(fetch_spec_raw(&cli1, &spec, &src1, true));
                match res {
                    Ok((body, final_url, meta)) => {
                        let obj = make_response_obj(ctx, body, final_url, &meta);
                        Ok(JsValue::from(obj))
                    }
                    Err(e) => Err(JsNativeError::error().with_message(e).into()),
                }
            })
        };

        let cli2 = eval_ctx.client.clone();
        let src2 = eval_ctx.source.clone();
        let ajax_fn = unsafe {
            NativeFunction::from_closure(move |_this, args, ctx| {
                let raw = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
                let spec = parse_legado_url_spec(&raw, &src2.book_source_url, None, 1);
                let res = tokio::runtime::Handle::current()
                    .block_on(fetch_spec_raw(&cli2, &spec, &src2, false));
                match res {
                    Ok((body, _, _)) => Ok(JsValue::from(js_string!(body.as_str()))),
                    Err(e) => Err(JsNativeError::error().with_message(e).into()),
                }
            })
        };

        let v_get = vars_rc.clone();
        let java_get_fn = unsafe {
            NativeFunction::from_closure(move |_this, args, ctx| {
                let k = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
                let val = v_get.borrow().get(&k).cloned().unwrap_or_default();
                Ok(JsValue::from(js_string!(val.as_str())))
            })
        };

        let v_put = vars_rc.clone();
        let java_put_fn = unsafe {
            NativeFunction::from_closure(move |_this, args, ctx| {
                let k = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
                let v = args.get_or_undefined(1).to_string(ctx)?.to_std_string_escaped();
                v_put.borrow_mut().insert(k.clone(), v.clone());
                Ok(JsValue::from(js_string!(v.as_str())))
            })
        };

        let encode_uri_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let s = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let enc_name = if args.len() > 1 {
                args.get_or_undefined(1).to_string(ctx)?.to_std_string_escaped()
            } else {
                "UTF-8".to_string()
            };
            let encoded = if let Some(enc) = Encoding::for_label(enc_name.trim().as_bytes()) {
                let (bytes, _, _) = enc.encode(&s);
                percent_encode_bytes(&bytes)
            } else {
                percent_encode_bytes(s.as_bytes())
            };
            Ok(JsValue::from(js_string!(encoded.as_str())))
        });

        let b64_enc_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let s = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let out = base64::engine::general_purpose::STANDARD.encode(s.as_bytes());
            Ok(JsValue::from(js_string!(out.as_str())))
        });

        let b64_dec_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let s = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let out = base64::engine::general_purpose::STANDARD
                .decode(s.trim())
                .map(|b| String::from_utf8_lossy(&b).into_owned())
                .unwrap_or_default();
            Ok(JsValue::from(js_string!(out.as_str())))
        });

        let hex_dec_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let s = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let clean: String = s.chars().filter(|c| c.is_ascii_hexdigit()).collect();
            let mut bytes = Vec::with_capacity(clean.len() / 2);
            let chars: Vec<u8> = clean.bytes().collect();
            let mut idx = 0;
            while idx + 1 < chars.len() {
                if let Ok(seg) = std::str::from_utf8(&chars[idx..idx + 2]) {
                    if let Ok(b) = u8::from_str_radix(seg, 16) {
                        bytes.push(b);
                    }
                }
                idx += 2;
            }
            let out = String::from_utf8_lossy(&bytes).into_owned();
            Ok(JsValue::from(js_string!(out.as_str())))
        });

        let aes_dec_fn = NativeFunction::from_fn_ptr(|_this, args, ctx| {
            let input = args.get_or_undefined(0).to_string(ctx)?.to_std_string_escaped();
            let key = args.get_or_undefined(1).to_string(ctx)?.to_std_string_escaped();
            let iv = args.get_or_undefined(2).to_string(ctx)?.to_std_string_escaped();
            let mode = args.get_or_undefined(3).to_string(ctx)?.to_std_string_escaped();
            let enc = args.get_or_undefined(4).to_string(ctx)?.to_std_string_escaped();
            let out = aes_decrypt_native(&input, &key, &iv, &mode, &enc).unwrap_or_default();
            Ok(JsValue::from(js_string!(out.as_str())))
        });

        let select = NativeFunction::from_fn_ptr(|_,args,ctx| {
            let mut arg=|i| args.get_or_undefined(i).to_string(ctx).map(|s|s.to_std_string_escaped());
            let input=arg(0)?;
            let rule=arg(1)?;
            let mode=arg(2)?;
            let base=ctx.global_object().get(js_string!("baseUrl"),ctx)?.to_string(ctx)?.to_std_string_escaped();
            let data=crate::legado::bridge_select(&input,&rule,&mode,&base);
            Ok(JsValue::from(js_string!(data.as_str())))
        });
        let ua=crate::legado::active_default_ua();
        let log_fn = NativeFunction::from_fn_ptr(|_this, _args, _ctx| Ok(JsValue::undefined()));

        let java_obj = ObjectInitializer::new(&mut ctx)
            .function(connect_fn, js_string!("connect"), 1)
            .function(ajax_fn, js_string!("ajax"), 1)
            .function(java_get_fn, js_string!("get"), 1)
            .function(java_put_fn, js_string!("put"), 2)
            .function(encode_uri_fn, js_string!("encodeURI"), 2)
            .function(b64_enc_fn, js_string!("base64Encode"), 1)
            .function(b64_dec_fn, js_string!("base64Decode"), 1)
            .function(hex_dec_fn, js_string!("hexDecodeToString"), 1)
            .function(aes_dec_fn, js_string!("_aesDecrypt"), 5)
            .function(select,js_string!("_select"),3)
            .property(js_string!("_ua"),js_string!(ua.as_str()),Attribute::all())
            .function(log_fn, js_string!("log"), 1)
            .build();
        let _ = ctx.register_global_property(js_string!("java"), java_obj, Attribute::all());

        ctx.runtime_limits_mut().set_loop_iteration_limit(25_000_000);
        ctx.eval(Source::from_bytes(include_str!("bridge.js")))
            .map_err(|e|format!("JS 接口初始化失败 {e}"))?;
        let lib = eval_ctx.source.js_lib.as_deref().unwrap_or("");
        let code = if lib.is_empty() {String::new()} else {
            tokio::runtime::Handle::current().block_on(crate::js_library::resolve(lib))?
        };
        if [&code[..],trimmed].iter().any(|s| s.contains("t2s") || s.contains("s2t")) {
            let zh=include_str!("../../frontend/zh-convert.js");
            let start=zh.find("const ZH_S2T_FROM").ok_or("缺少简繁表")?;
            let end=zh.find("function zhConvertHtml").ok_or("缺少简繁函数")?;
            let code=format!("(function(){{ {}\njava.s2t=s=>zhConvertText(String(s),'s2t');java.t2s=s=>zhConvertText(String(s),'t2s');}})()", &zh[start..end]);
            ctx.eval(Source::from_bytes(&code)).map_err(|e|format!("简繁表加载失败 {e}"))?;
        }
        if !code.is_empty() {
            ctx.eval(Source::from_bytes(&code)).map_err(|e|format!("jsLib 执行失败 {e}"))?;
        }
        let val = ctx
            .eval(Source::from_bytes(trimmed.as_bytes()))
            .map_err(|e| format!("JS 执行失败: {e}"))?;

        eval_ctx.vars = vars_rc.borrow().clone();

        if let Some(obj) = val.as_object() {
            let b_prop = obj
                .get(js_string!("__legadoBody"), &mut ctx)
                .ok()
                .and_then(|v| v.as_string().map(|s| s.to_std_string_escaped()));
            let u_prop = obj
                .get(js_string!("__legadoUrl"), &mut ctx)
                .ok()
                .and_then(|v| v.as_string().map(|s| s.to_std_string_escaped()));
            if let (Some(b), Some(u)) = (b_prop, u_prop) {
                return Ok(JsEvalOutcome {
                    text: b.clone(),
                    response_override: Some((b, u)),
                });
            }
        }

        if val.is_undefined() || val.is_null() {
            return Ok(JsEvalOutcome {
                text: String::new(),
                response_override: None,
            });
        }

        if val.as_object().is_some_and(|obj|obj.is_array()) {
            let text = ctx
                .global_object()
                .get(js_string!("JSON"), &mut ctx)
                .ok()
                .and_then(|j| j.as_object())
                .and_then(|j| j.get(js_string!("stringify"), &mut ctx).ok())
                .and_then(|f| f.as_callable())
                .and_then(|f| f.call(&JsValue::undefined(), &[val.clone()], &mut ctx).ok())
                .and_then(|v| v.as_string().map(|s| s.to_std_string_escaped()));
            if let Some(json_str) = text {
                return Ok(JsEvalOutcome { text: json_str, response_override: None });
            }
            let encoded=val.to_json(&mut ctx).map_err(|e|format!("JS 数组转换失败 {e}"))?;
            return Ok(JsEvalOutcome {text:encoded.unwrap_or_default().to_string(),response_override:None});
        }
        let out_str = val
            .to_string(&mut ctx)
            .map(|s| s.to_std_string_escaped())
            .unwrap_or_default();
        Ok(JsEvalOutcome {
            text: out_str,
            response_override: None,
        })
    })
}

pub fn eval_js_template_braces(
    input: &str,
    result_str: &str,
    eval_ctx: &mut JsEvalContext,
) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        // Handle nested `{{{{page}}*12-12}}` by tracking balanced `{{` / `}}` depth
        let mut depth = 1usize;
        let bytes = after.as_bytes();
        let mut idx = 0usize;
        let mut close_pos = None;
        while idx + 1 < bytes.len() {
            if bytes[idx] == b'{' && bytes[idx + 1] == b'{' {
                depth += 1;
                idx += 2;
            } else if bytes[idx] == b'}' && bytes[idx + 1] == b'}' {
                depth -= 1;
                if depth == 0 {
                    close_pos = Some(idx);
                    break;
                }
                idx += 2;
            } else {
                idx += 1;
            }
        }
        if let Some(end) = close_pos {
            let raw_expr = after[..end].trim();
            let expr = raw_expr
                .replace("{{page}}", "page")
                .replace("{{key}}", "key")
                .replace("{{baseUrl}}", "baseUrl");
            let expr_t = expr.trim();
            if expr_t.is_empty() {
                // keep empty
            } else if expr_t == "baseUrl" {
                out.push_str(&eval_ctx.base_url);
            } else if expr_t == "key" || expr_t == "searchKey" {
                out.push_str(&eval_ctx.key);
            } else if expr_t == "page" || expr_t == "searchPage" {
                out.push_str(&eval_ctx.page.to_string());
            } else {
                match eval_legado_js(expr_t, result_str, None, eval_ctx) {
                    Ok(res) => out.push_str(&res.text),
                    Err(_) => {
                        out.push_str("{{");
                        out.push_str(raw_expr);
                        out.push_str("}}");
                    }
                }
            }
            rest = &after[end + 2..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

/* ============================================================================
   Zero-dependency Pure-Rust AES-128/192/256 (CBC & ECB) Decryptor
   Used by `java.decryptAES` / `java.aesBase64DecodeToString` / `createSymmetricCrypto`
   ============================================================================ */

const AES_SBOX: [u8; 256] = [
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
];

const AES_INV_SBOX: [u8; 256] = [
    0x52,0x09,0x6a,0xd5,0x30,0x36,0xa5,0x38,0xbf,0x40,0xa3,0x9e,0x81,0xf3,0xd7,0xfb,
    0x7c,0xe3,0x39,0x82,0x9b,0x2f,0xff,0x87,0x34,0x8e,0x43,0x44,0xc4,0xde,0xe9,0xcb,
    0x54,0x7b,0x94,0x32,0xa6,0xc2,0x23,0x3d,0xee,0x4c,0x95,0x0b,0x42,0xfa,0xc3,0x4e,
    0x08,0x2e,0xa1,0x66,0x28,0xd9,0x24,0xb2,0x76,0x5b,0xa2,0x49,0x6d,0x8b,0xd1,0x25,
    0x72,0xf8,0xf6,0x64,0x86,0x68,0x98,0x16,0xd4,0xa4,0x5c,0xcc,0x5d,0x65,0xb6,0x92,
    0x6c,0x70,0x48,0x50,0xfd,0xed,0xb9,0xda,0x5e,0x15,0x46,0x57,0xa7,0x8d,0x9d,0x84,
    0x90,0xd8,0xab,0x00,0x8c,0xbc,0xd3,0x0a,0xf7,0xe4,0x58,0x05,0xb8,0xb3,0x45,0x06,
    0xd0,0x2c,0x1e,0x8f,0xca,0x3f,0x0f,0x02,0xc1,0xaf,0xbd,0x03,0x01,0x13,0x8a,0x6b,
    0x3a,0x91,0x11,0x41,0x4f,0x67,0xdc,0xea,0x97,0xf2,0xcf,0xce,0xf0,0xb4,0xe6,0x73,
    0x96,0xac,0x74,0x22,0xe7,0xad,0x35,0x85,0xe2,0xf9,0x37,0xe8,0x1c,0x75,0xdf,0x6e,
    0x47,0xf1,0x1a,0x71,0x1d,0x29,0xc5,0x89,0x6f,0xb7,0x62,0x0e,0xaa,0x18,0xbe,0x1b,
    0xfc,0x56,0x3e,0x4b,0xc6,0xd2,0x79,0x20,0x9a,0xdb,0xc0,0xfe,0x78,0xcd,0x5a,0xf4,
    0x1f,0xdd,0xa8,0x33,0x88,0x07,0xc7,0x31,0xb1,0x12,0x10,0x59,0x27,0x80,0xec,0x5f,
    0x60,0x51,0x7f,0xa9,0x19,0xb5,0x4a,0x0d,0x2d,0xe5,0x7a,0x9f,0x93,0xc9,0x9c,0xef,
    0xa0,0xe0,0x3b,0x4d,0xae,0x2a,0xf5,0xb0,0xc8,0xeb,0xbb,0x3c,0x83,0x53,0x99,0x61,
    0x17,0x2b,0x04,0x7e,0xba,0x77,0xd6,0x26,0xe1,0x69,0x14,0x63,0x55,0x21,0x0c,0x7d,
];

fn gf_mul(mut a: u8, mut b: u8) -> u8 {
    let mut r = 0u8;
    while b != 0 {
        if b & 1 != 0 {
            r ^= a;
        }
        let hi = a & 0x80;
        a <<= 1;
        if hi != 0 {
            a ^= 0x1b;
        }
        b >>= 1;
    }
    r
}

fn aes_expand_key(key: &[u8]) -> Option<(Vec<[u8; 4]>, usize)> {
    let nk = match key.len() {
        16 => 4,
        24 => 6,
        32 => 8,
        _ => return None,
    };
    let nr = nk + 6;
    let total = 4 * (nr + 1);
    let rcon: [u8; 10] = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
    let mut w = Vec::with_capacity(total);
    for i in 0..nk {
        w.push([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
    }
    for i in nk..total {
        let mut t = w[i - 1];
        if i % nk == 0 {
            t = [AES_SBOX[t[1] as usize] ^ rcon[i / nk - 1], AES_SBOX[t[2] as usize], AES_SBOX[t[3] as usize], AES_SBOX[t[0] as usize]];
        } else if nk > 6 && i % nk == 4 {
            t = [AES_SBOX[t[0] as usize], AES_SBOX[t[1] as usize], AES_SBOX[t[2] as usize], AES_SBOX[t[3] as usize]];
        }
        let p = w[i - nk];
        w.push([p[0] ^ t[0], p[1] ^ t[1], p[2] ^ t[2], p[3] ^ t[3]]);
    }
    Some((w, nr))
}

fn aes_decrypt_block(blk: &[u8; 16], w: &[[u8; 4]], nr: usize) -> [u8; 16] {
    let mut s = *blk;
    let add_rk = |st: &mut [u8; 16], round: usize| {
        for c in 0..4 {
            let kw = w[4 * round + c];
            st[4 * c] ^= kw[0];
            st[4 * c + 1] ^= kw[1];
            st[4 * c + 2] ^= kw[2];
            st[4 * c + 3] ^= kw[3];
        }
    };
    let inv_sr = |st: [u8; 16]| -> [u8; 16] {
        [
            st[0], st[13], st[10], st[7], st[4], st[1], st[14], st[11],
            st[8], st[5], st[2], st[15], st[12], st[9], st[6], st[3],
        ]
    };
    add_rk(&mut s, nr);
    for r in (1..nr).rev() {
        s = inv_sr(s);
        for b in &mut s {
            *b = AES_INV_SBOX[*b as usize];
        }
        add_rk(&mut s, r);
        for c in 0..4 {
            let (a0, a1, a2, a3) = (s[4 * c], s[4 * c + 1], s[4 * c + 2], s[4 * c + 3]);
            s[4 * c] = gf_mul(a0, 14) ^ gf_mul(a1, 11) ^ gf_mul(a2, 13) ^ gf_mul(a3, 9);
            s[4 * c + 1] = gf_mul(a0, 9) ^ gf_mul(a1, 14) ^ gf_mul(a2, 11) ^ gf_mul(a3, 13);
            s[4 * c + 2] = gf_mul(a0, 13) ^ gf_mul(a1, 9) ^ gf_mul(a2, 14) ^ gf_mul(a3, 11);
            s[4 * c + 3] = gf_mul(a0, 11) ^ gf_mul(a1, 13) ^ gf_mul(a2, 9) ^ gf_mul(a3, 14);
        }
    }
    s = inv_sr(s);
    for b in &mut s {
        *b = AES_INV_SBOX[*b as usize];
    }
    add_rk(&mut s, 0);
    s
}

fn aes_decrypt_native(input: &str, key_str: &str, iv_str: &str, transformation: &str, enc: &str) -> Option<String> {
    let ct: Vec<u8> = if enc.eq_ignore_ascii_case("hex") {
        let clean: String = input.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        if clean.len() < 32 || clean.len() % 2 != 0 {
            return None;
        }
        (0..clean.len())
            .step_by(2)
            .filter_map(|i| u8::from_str_radix(&clean[i..i + 2], 16).ok())
            .collect()
    } else {
        let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
        base64::engine::general_purpose::STANDARD
            .decode(cleaned.as_bytes())
            .ok()?
    };
    if ct.len() < 16 {
        return None;
    }
    let key_bytes = key_str.as_bytes();
    let padded_key: Vec<u8> = match key_bytes.len() {
        16 | 24 | 32 => key_bytes.to_vec(),
        n if n < 16 => { let mut k = key_bytes.to_vec(); k.resize(16, 0); k }
        n if n < 24 => { let mut k = key_bytes.to_vec(); k.resize(24, 0); k }
        _ => key_bytes[..32].to_vec(),
    };
    let (w, nr) = aes_expand_key(&padded_key)?;
    let is_ecb = transformation.to_ascii_uppercase().contains("/ECB/");
    let mut prev = [0u8; 16];
    let iv_bytes = iv_str.as_bytes();
    let copy_len = iv_bytes.len().min(16);
    prev[..copy_len].copy_from_slice(&iv_bytes[..copy_len]);

    let blocks = ct.len() / 16;
    let mut out = Vec::with_capacity(blocks * 16);
    for b in 0..blocks {
        let blk: [u8; 16] = ct[b * 16..(b + 1) * 16].try_into().ok()?;
        let mut dec = aes_decrypt_block(&blk, &w, nr);
        if !is_ecb {
            for i in 0..16 {
                dec[i] ^= prev[i];
            }
            prev = blk;
        }
        out.extend_from_slice(&dec);
    }
    if !transformation.to_ascii_uppercase().contains("NOPADDING") {
        if let Some(&pad) = out.last() {
            let p = pad as usize;
            if p >= 1 && p <= 16 && out.len() >= p && out[out.len() - p..].iter().all(|&x| x == pad) {
                out.truncate(out.len() - p);
            }
        }
    }
    Some(String::from_utf8_lossy(&out).into_owned())
}

#[cfg(test)]
mod aes_tests {
    use super::*;

    #[test]
    fn fips197_aes128_decrypt_vector() {
        let key: [u8; 16] = [
            0x2b, 0x7e, 0x15, 0x16, 0x28, 0xae, 0xd2, 0xa6,
            0xab, 0xf7, 0x15, 0x88, 0x09, 0xcf, 0x4f, 0x3c,
        ];
        let ct: [u8; 16] = [
            0x39, 0x25, 0x84, 0x1d, 0x02, 0xdc, 0x09, 0xfb,
            0xdc, 0x11, 0x85, 0x97, 0x19, 0x6a, 0x0b, 0x32,
        ];
        let expected_pt: [u8; 16] = [
            0x32, 0x43, 0xf6, 0xa8, 0x88, 0x5a, 0x30, 0x8d,
            0x31, 0x31, 0x98, 0xa2, 0xe0, 0x37, 0x07, 0x34,
        ];
        let (w, nr) = aes_expand_key(&key).unwrap();
        assert_eq!(nr, 10);
        assert_eq!(aes_decrypt_block(&ct, &w, nr), expected_pt);
    }
}

pub fn split_rule_and_js(raw: &str) -> (&str, Option<&str>, &str) {
    if let Some(start) = raw.find("<js>") {
        let before = raw[..start].trim();
        let after_start = &raw[start + 4..];
        if let Some(end) = after_start.find("</js>") {
            let js_code = after_start[..end].trim();
            let after = after_start[end + 5..].trim();
            return (before, Some(js_code), after);
        }
        return (before, Some(after_start.trim()), "");
    }
    if let Some(idx) = raw.find("@js:") {
        let before = raw[..idx].trim();
        let js_code = raw[idx + 4..].trim();
        return (before, Some(js_code), "");
    }
    (raw, None, "")
}

pub fn apply_js_postprocess(
    raw_rule: &str,
    extracted: String,
    eval_ctx: &mut JsEvalContext,
) -> String {
    let (_, js_opt, after) = split_rule_and_js(raw_rule);
    let mut val = extracted;
    if let Some(js_code) = js_opt {
        match eval_legado_js(js_code, &val, None, eval_ctx) {
            Ok(outcome) => val = outcome.text,
            Err(err) => crate::legado::trace(||format!("字段脚本失败 {} · {err}",raw_rule.chars().take(64).collect::<String>())),
        }
    }
    if !after.is_empty() {
        let substituted = after.replace("{{result}}", &val);
        if substituted.contains("{{") {
            return eval_js_template_braces(&substituted, &val, eval_ctx);
        }
        return substituted;
    }
    val
}
