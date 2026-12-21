(function(java) {
  function response(r) {
    const headers = JSON.parse(r.__headers);
    const values = name => headers[String(name).toLowerCase()] || [];
    const last = name => { const a = values(name); return a.length ? a[a.length-1] : null; };
    const entries = Object.keys(headers).map(k => [k, last(k)]);
    const h = Object.fromEntries(entries);
    Object.defineProperties(h, {
      get: {value:last}, values:{value:key=>list(values(key).slice())},
      names:{value:()=>list(Object.keys(headers))},
      toString:{value:()=>entries.map(pair=>pair.join(": ")).join("\n")}
    });
    r.headers = () => h;
    r.header = last;
    r.code = () => r.__code;
    r.isSuccessful = () => r.__code >= 200 && r.__code < 300;
    r.toString = () => r.body();
    return r;
  }
  if (result && typeof result.body === "function") response(result);
  const connect = java.connect, ajax = java.ajax;
  function request(url, headers, opts) {
    const raw = String(url);
    if (!headers && !opts) return raw;
    const idx = raw.search(/,\s*\{/);
    const settings = idx < 0 ? {} : JSON.parse(raw.slice(idx+1));
    if (headers) {
      const extra = typeof headers === "string" ? JSON.parse(headers) : headers;
      settings.headers = Object.assign({}, settings.headers || {}, extra);
    }
    return (idx < 0 ? raw : raw.slice(0,idx)) + "," + JSON.stringify(Object.assign(settings,opts));
  }
  java.connect = (url, headers) => response(connect(request(url,headers)));
  java.getResponse = java.connect;
  java.ajax = (url, headers) => ajax(request(url,headers));
  java.post = (url, body, headers) => response(connect(request(url,headers,{method:"POST",body})));
  java.postForm = (url, body, headers) => {
    const extra = headers ? (typeof headers === "string" ? JSON.parse(headers) : headers) : {};
    return java.post(url, body, Object.assign({ "Content-Type": "application/x-www-form-urlencoded" }, extra)).body();
  };
  java.ajaxAll = urls => list(Array.from(urls, u=>java.connect(u)));
  java.webView = (html,url,js) => {
    if (html) throw Error("java.webView 暂不支持内联 HTML");
    return ajax(request(url,null,{webView:true,webJs:js||""}));
  };
  const readCookie = cookie.getCookie;
  cookie.getCookie = (url, key) => {
    const all = readCookie(url);
    if (!key) return all;
    const prefix=String(key)+"=";
    const match=all.split(";").map(v=>v.trim()).find(v=>v.startsWith(prefix));
    return match ? match.slice(prefix.length) : "";
  };
  java.getCookie = cookie.getCookie;
  let content = typeof result === "string" ? result : result.body();
  const read = (rule,mode,html) => JSON.parse(java._select(String(html),String(rule),mode));
  function element(obj) {
    if (typeof obj !== "object" || obj === null || !obj.outer) return obj;
    return {
      text:()=>obj.text, html:()=>obj.inner, outerHtml:()=>obj.outer,
      attr:k=>obj.attrs[k] || "", toString:()=>obj.outer, toJSON:()=>obj.outer,
      select:css=>elements("@css:"+css,obj.inner),
      selectFirst:css=>elements("@css:"+css,obj.inner).first()
    };
  }
  function list(a) {
    a.get = i=>a[i]; a.size=()=>a.length; a.toArray=()=>a.slice();
    a.first=()=>a[0]||null; a.last=()=>a[a.length-1]||null;
    a.attr=k=>a[0]&&typeof a[0].attr==="function"?a[0].attr(k):"";
    a.text=()=>a.map(x=>x&&typeof x.text==="function"?x.text():String(x??"")).join(" ");
    a.html=()=>a.map(x=>x&&typeof x.html==="function"?x.html():String(x??"")).join("\n");
    a.select=css=>list(a.flatMap(x=>x&&typeof x.select==="function"?x.select(css):[]));
    a.selectFirst=css=>a.select(css).first();
    return a;
  }
  function elements(rule,html) {return list(read(rule,"nodes",html).map(element))}
  globalThis.org = {
    jsoup: {
      Jsoup: {
        parse: html => {
          const s = String(html ?? "");
          return {
            select: css => elements("@css:" + css, s),
            selectFirst: css => elements("@css:" + css, s).first(),
            text: () => s.replace(/<[^>]+>/g, ""),
            html: () => s,
            outerHtml: () => s
          };
        }
      }
    }
  };
  globalThis.ycy = { toast: () => {}, log: () => {} };
  java.setContent = html=>{content=String(html)};
  java.getString = (rule,url=false)=>read(rule,url===true?"url":"text",content);
  java.getStringList = (rule,url=false)=>list(read(rule,url===true?"urls":"list",content));
  java.getElements = rule=>elements(rule,content);
  java.getElement = rule=>java.getElements(rule).first();
  java.urlEncode = java.encodeURI;
  java.urlDecode = s=>decodeURIComponent(String(s).replace(/\+/g," "));
  java.getWebViewUA = ()=>java._ua;
})(java);
