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
    if let Ok(mut jar) = cookie_jar().lock() {
        jar.remove(&host);
    }
    persist_cookie_jar();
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
            js_string!("page"),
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
            .function(select,js_string!("_select"),3)
            .property(js_string!("_ua"),js_string!(ua.as_str()),Attribute::all())
            .function(log_fn, js_string!("log"), 1)
            .build();
        let _ = ctx.register_global_property(js_string!("java"), java_obj, Attribute::all());

        ctx.runtime_limits_mut().set_loop_iteration_limit(2_000_000);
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
        if let Some(end) = after.find("}}") {
            let expr = after[..end].trim();
            if expr.is_empty() {
                // keep empty
            } else if expr == "baseUrl" {
                out.push_str(&eval_ctx.base_url);
            } else if expr == "key" {
                out.push_str(&eval_ctx.key);
            } else if expr == "page" {
                out.push_str(&eval_ctx.page.to_string());
            } else {
                match eval_legado_js(expr, result_str, None, eval_ctx) {
                    Ok(res) => out.push_str(&res.text),
                    Err(_) => {
                        out.push_str("{{");
                        out.push_str(expr);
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
