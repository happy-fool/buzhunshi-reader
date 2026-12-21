(function(java) {
  // Annex-B & Web standard polyfills missing in Boa without annex-b feature
  if (typeof String.prototype.substr !== "function") {
    Object.defineProperty(String.prototype, "substr", {
      writable: true,
      configurable: true,
      value: function(start, length) {
        const s = String(this);
        const len = s.length;
        let from = Number(start) || 0;
        if (from < 0) from = Math.max(len + from, 0);
        if (from >= len) return "";
        if (length === undefined) return s.slice(from);
        const n = Math.max(0, Number(length) || 0);
        return s.slice(from, from + n);
      }
    });
  }
  if (typeof globalThis.escape !== "function") {
    const hex = "0123456789ABCDEF";
    const safe = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@*_+-./";
    globalThis.escape = function(str) {
      const s = String(str);
      let out = "";
      for (let i = 0; i < s.length; i++) {
        const ch = s.charAt(i);
        const code = s.charCodeAt(i);
        if (safe.indexOf(ch) >= 0) out += ch;
        else if (code < 256) out += "%" + hex.charAt(code >> 4) + hex.charAt(code & 15);
        else out += "%u" + hex.charAt((code >> 12) & 15) + hex.charAt((code >> 8) & 15) + hex.charAt((code >> 4) & 15) + hex.charAt(code & 15);
      }
      return out;
    };
  }
  if (typeof globalThis.unescape !== "function") {
    globalThis.unescape = function(str) {
      return String(str)
        .replace(/%u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    };
  }
  const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  if (typeof globalThis.btoa !== "function") {
    globalThis.btoa = function(input) {
      const s = String(input);
      let out = "", i = 0;
      while (i < s.length) {
        const c1 = s.charCodeAt(i++) & 255;
        const has2 = i < s.length, c2 = has2 ? (s.charCodeAt(i++) & 255) : 0;
        const has3 = i < s.length, c3 = has3 ? (s.charCodeAt(i++) & 255) : 0;
        out += B64_CHARS.charAt(c1 >> 2);
        out += B64_CHARS.charAt(((c1 & 3) << 4) | (c2 >> 4));
        out += has2 ? B64_CHARS.charAt(((c2 & 15) << 2) | (c3 >> 6)) : "=";
        out += has3 ? B64_CHARS.charAt(c3 & 63) : "=";
      }
      return out;
    };
  }
  if (typeof globalThis.atob !== "function") {
    globalThis.atob = function(input) {
      const s = String(input).replace(/[\t\n\f\r ]+/g, "").replace(/=+$/, "");
      let out = "", buf = 0, bits = 0;
      for (let i = 0; i < s.length; i++) {
        const v = B64_CHARS.indexOf(s.charAt(i));
        if (v < 0) continue;
        buf = (buf << 6) | v;
        bits += 6;
        if (bits >= 8) {
          bits -= 8;
          out += String.fromCharCode((buf >> bits) & 255);
        }
      }
      return out;
    };
  }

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
  java.aJax = java.ajax; // YiCiYuan comic source alias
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

  // Native-backed fast AES decryption helpers (YiCiYuan + Legado 3.0)
  java.decryptAES = (b64Data, key, iv) => java._aesDecrypt(String(b64Data ?? ""), String(key ?? ""), String(iv ?? ""), "AES/CBC/PKCS7Padding", "base64");
  java.aesBase64DecodeToString = (data, key, transformation, iv) => java._aesDecrypt(String(data ?? ""), String(key ?? ""), String(iv ?? ""), String(transformation || "AES/CBC/PKCS5Padding"), "base64");
  java.aesDecodeToString = (data, key, transformation, iv) => {
    const s = String(data ?? "").trim();
    const isHex = /^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0;
    return java._aesDecrypt(s, String(key ?? ""), String(iv ?? ""), String(transformation || "AES/CBC/PKCS5Padding"), isHex ? "hex" : "base64");
  };
  java.createSymmetricCrypto = (transformation, key, iv) => {
    const t = String(transformation || "AES/CBC/PKCS5Padding"), k = String(key ?? ""), v = String(iv ?? "");
    return {
      decryptStr: data => java.aesDecodeToString(data, k, t, v),
      decryptBase64: data => java.aesBase64DecodeToString(data, k, t, v),
      decryptHex: data => java._aesDecrypt(String(data ?? ""), k, v, t, "hex")
    };
  };

  // Compact RFC-1321 MD5 (UTF-8) for comic/novel API request signing
  function md5Hex(input) {
    const utf8 = unescape(encodeURIComponent(String(input ?? "")));
    const n = utf8.length, words = [];
    for (let i = 0; i < n; i++) words[i >> 2] |= utf8.charCodeAt(i) << ((i % 4) * 8);
    words[n >> 2] |= 0x80 << ((n % 4) * 8);
    const totalWords = (((n + 8) >> 6) + 1) * 16;
    while (words.length < totalWords) words.push(0);
    words[totalWords - 2] = (n * 8) >>> 0;
    words[totalWords - 1] = Math.floor((n * 8) / 4294967296);
    const add = (x, y) => (x + y) | 0;
    const rol = (x, c) => (x << c) | (x >>> (32 - c));
    const cmn = (q, a, b, x, s, t) => add(rol(add(add(a, q), add(x, t)), s), b);
    const ff = (a, b, c, d, x, s, t) => cmn((b & c) | (~b & d), a, b, x, s, t);
    const gg = (a, b, c, d, x, s, t) => cmn((b & d) | (c & ~d), a, b, x, s, t);
    const hh = (a, b, c, d, x, s, t) => cmn(b ^ c ^ d, a, b, x, s, t);
    const ii = (a, b, c, d, x, s, t) => cmn(c ^ (b | ~d), a, b, x, s, t);
    let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
    for (let i = 0; i < totalWords; i += 16) {
      const oa = a, ob = b, oc = c, od = d;
      a = ff(a, b, c, d, words[i], 7, -680876936); d = ff(d, a, b, c, words[i+1], 12, -389564586); c = ff(c, d, a, b, words[i+2], 17, 606105819); b = ff(b, c, d, a, words[i+3], 22, -1044525330);
      a = ff(a, b, c, d, words[i+4], 7, -176418897); d = ff(d, a, b, c, words[i+5], 12, 1200080426); c = ff(c, d, a, b, words[i+6], 17, -1473231341); b = ff(b, c, d, a, words[i+7], 22, -45705983);
      a = ff(a, b, c, d, words[i+8], 7, 1770035416); d = ff(d, a, b, c, words[i+9], 12, -1958414417); c = ff(c, d, a, b, words[i+10], 17, -42063); b = ff(b, c, d, a, words[i+11], 22, -1990404162);
      a = ff(a, b, c, d, words[i+12], 7, 1804603682); d = ff(d, a, b, c, words[i+13], 12, -40341101); c = ff(c, d, a, b, words[i+14], 17, -1502002290); b = ff(b, c, d, a, words[i+15], 22, 1236535329);
      a = gg(a, b, c, d, words[i+1], 5, -165796510); d = gg(d, a, b, c, words[i+6], 9, -1069501632); c = gg(c, d, a, b, words[i+11], 14, 643717713); b = gg(b, c, d, a, words[i], 20, -373897302);
      a = gg(a, b, c, d, words[i+5], 5, -701558691); d = gg(d, a, b, c, words[i+10], 9, 38016083); c = gg(c, d, a, b, words[i+15], 14, -660478335); b = gg(b, c, d, a, words[i+4], 20, -405537848);
      a = gg(a, b, c, d, words[i+9], 5, 568446438); d = gg(d, a, b, c, words[i+14], 9, -1019803690); c = gg(c, d, a, b, words[i+3], 14, -187363961); b = gg(b, c, d, a, words[i+8], 20, 1163531501);
      a = gg(a, b, c, d, words[i+13], 5, -1444681467); d = gg(d, a, b, c, words[i+2], 9, -51403784); c = gg(c, d, a, b, words[i+7], 14, 1735328473); b = gg(b, c, d, a, words[i+12], 20, -1926607734);
      a = hh(a, b, c, d, words[i+5], 4, -378558); d = hh(d, a, b, c, words[i+8], 11, -2022574463); c = hh(c, d, a, b, words[i+11], 16, 1839030562); b = hh(b, c, d, a, words[i+14], 23, -35309556);
      a = hh(a, b, c, d, words[i+1], 4, -1530992060); d = hh(d, a, b, c, words[i+4], 11, 1272893353); c = hh(c, d, a, b, words[i+7], 16, -155497632); b = hh(b, c, d, a, words[i+10], 23, -1094730640);
      a = hh(a, b, c, d, words[i+13], 4, 681279174); d = hh(d, a, b, c, words[i], 11, -358537222); c = hh(c, d, a, b, words[i+3], 16, -722521979); b = hh(b, c, d, a, words[i+6], 23, 76029189);
      a = hh(a, b, c, d, words[i+9], 4, -640364487); d = hh(d, a, b, c, words[i+12], 11, -421815835); c = hh(c, d, a, b, words[i+15], 16, 530742520); b = hh(b, c, d, a, words[i+2], 23, -995338651);
      a = ii(a, b, c, d, words[i], 6, -198630844); d = ii(d, a, b, c, words[i+7], 10, 1126891415); c = ii(c, d, a, b, words[i+14], 15, -1416354905); b = ii(b, c, d, a, words[i+5], 21, -57434055);
      a = ii(a, b, c, d, words[i+12], 6, 1700485571); d = ii(d, a, b, c, words[i+3], 10, -1894986606); c = ii(c, d, a, b, words[i+10], 15, -1051523); b = ii(b, c, d, a, words[i+1], 21, -2054922799);
      a = ii(a, b, c, d, words[i+8], 6, 1873313359); d = ii(d, a, b, c, words[i+15], 10, -30611744); c = ii(c, d, a, b, words[i+6], 15, -1560198380); b = ii(b, c, d, a, words[i+13], 21, 1309151649);
      a = ii(a, b, c, d, words[i+4], 6, -145523070); d = ii(d, a, b, c, words[i+11], 10, -1120210379); c = ii(c, d, a, b, words[i+2], 15, 718787259); b = ii(b, c, d, a, words[i+9], 21, -343485551);
      a = add(a, oa); b = add(b, ob); c = add(c, oc); d = add(d, od);
    }
    const hex = "0123456789abcdef";
    let res = "";
    for (const w of [a, b, c, d]) {
      for (let j = 0; j < 4; j++) {
        const byte = (w >>> (j * 8)) & 255;
        res += hex.charAt(byte >> 4) + hex.charAt(byte & 15);
      }
    }
    return res;
  }
  java.md5Encode = md5Hex;
  java.md5Encode16 = s => md5Hex(s).slice(8, 24);
  java.hexEncodeToString = s => {
    const utf8 = unescape(encodeURIComponent(String(s ?? "")));
    let out = "";
    for (let i = 0; i < utf8.length; i++) out += ("0" + utf8.charCodeAt(i).toString(16)).slice(-2);
    return out;
  };
  java.toast = () => {};
  java.longToast = () => {};
  java.timeFormat = ts => {
    const d = new Date(Number(ts) || Date.now());
    const p = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  java.toNumChapter = s => String(s ?? "");

  if (typeof source === "object" && source) {
    if (!source.getLoginHeader) source.getLoginHeader = () => "";
    if (!source.getLoginHeaderMap) source.getLoginHeaderMap = () => ({});
    if (!source.getLoginInfo) source.getLoginInfo = () => "";
    if (!source.getLoginInfoMap) source.getLoginInfoMap = () => ({});
  }
  if (typeof globalThis.book === "undefined") {
    globalThis.book = { bookUrl: typeof baseUrl === "string" ? baseUrl : "", getVariable: () => "", putVariable: () => {} };
  }
  if (typeof globalThis.chapter === "undefined") {
    globalThis.chapter = { url: typeof baseUrl === "string" ? baseUrl : "", title: "" };
  }

  java.setContent = html=>{content=String(html)};
  java.getString = (rule,url=false)=>read(rule,url===true?"url":"text",content);
  java.getStringList = (rule,url=false)=>list(read(rule,url===true?"urls":"list",content));
  java.getElements = rule=>elements(rule,content);
  java.getElement = rule=>java.getElements(rule).first();
  java.urlEncode = java.encodeURI;
  java.urlDecode = s=>decodeURIComponent(String(s).replace(/\+/g," "));
  java.getWebViewUA = ()=>java._ua;
})(java);
