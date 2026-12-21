const paletteFields = [
  ['bg', '正文背景'],
  ['text', '正文文字'],
  ['accent', '强调色'],
  ['panel', '设置面板'],
  ['uiText', '面板文字'],
  ['chrome', '工具栏背景'],
  ['chromeText', '工具栏文字']
];
const hexColor = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);

function validPalette(value) {
  if (!value || !paletteFields.every(([key]) => hexColor(value[key]))) return null;
  return Object.fromEntries(paletteFields.map(([key]) => [key, value[key]]));
}

function activeReaderTheme() {
  return validPalette(t.value.customTheme) || cs[t.value.theme] || cs.beige;
}

function readerPaletteStyles() {
  const colors = validPalette(t.value.customTheme);
  const theme = activeReaderTheme();
  const imageStyles = readerImageStyles(readerImageValue.value,t.value.readerBackground,theme.bg);
  if (!colors) return imageStyles;
  const tint = weight => 'color-mix(in srgb,'+colors.uiText+' '+weight+'%,'+colors.panel+')';
  return {
    '--reader-bg': colors.bg,
    '--reader-text': colors.text,
    '--reader-accent': colors.accent,
    '--panel-bg': colors.panel,
    '--panel-text': colors.uiText,
    '--panel-sub': tint(65),
    '--toolbar-bg': colors.chrome,
    '--tb-bg': colors.chrome,
    '--tb-text': colors.chromeText,
    '--border': tint(16),
    '--hover-bg': tint(9),
    '--btn-bg': colors.panel,
    '--btn-border': tint(23),
    '--slider-bg': tint(26),
    '--reading-chrome': colors.chrome,
    ...imageStyles
  };
}

function themeContrast(foreground, background) {
  function luminance(color) {
    const rgb = color.slice(1).match(/../g).map(hex => parseInt(hex, 16)/255);
    const linear = rgb.map(v => v <= .04045 ? v/.04045 : ((v+.055)/1.055)**2.4);
    return linear[0]*.2126 + linear[1]*.7152 + linear[2]*.0722;
  }
  const a = luminance(foreground), b = luminance(background);
  return ((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(1);
}

function showThemeSettings(host) {
  host.innerHTML = `<div class="preference-intro">选一个内置主题作为底色，再调整正文与界面的配色。</div>
    <label class="preference-label">内置主题 <select data-base aria-label="内置主题"></select></label>
    <div class="palette-fields"></div>
    <fieldset class="reader-image-settings"><legend>正文背景图片</legend>
      <div class="reader-image-controls">
        <label>图片文件 <input type="file" accept="image/png,image/jpeg,image/webp,image/bmp" aria-label="背景图片文件"></label>
        <label>填充方式 <select data-image-fit aria-label="背景图片填充方式"><option value="cover">铺满</option><option value="contain">完整显示</option><option value="stretch">拉伸</option></select></label>
        <label>图片浓度 <input type="range" data-image-opacity min="0" max="100" aria-label="背景图片浓度"><output></output></label>
        <button data-image-remove>移除图片</button>
      </div><p data-image-status role="status"></p>
    </fieldset>
    <div class="palette-preview"><div class="palette-preview-bar">阅读预览</div>
      <div class="palette-preview-page"><strong>春日读记</strong><p>窗外雨声渐歇，翻过一页，微风吹动了树梢。</p><span>━━━━━━━━</span></div>
    </div>
    <div class="preference-actions"><button data-apply class="pref-primary">应用自定义配色</button><button data-restore>使用内置配色</button></div>
    <p class="preference-status palette-status" role="status"></p>
    <section class="theme-library" aria-label="我的主题">
      <h3>我的主题</h3>
      <div class="theme-library-fields">
        <label class="preference-label">新主题名称 <input data-theme-name maxlength="48" aria-label="新主题名称" placeholder="例如 山间晨雾"></label>
        <label class="preference-label">已保存的主题 <select aria-label="已保存的主题"></select></label>
      </div>
      <div class="preference-actions"><button data-save-theme>添加新主题</button><button data-load-theme>应用所选主题</button><button data-update-theme>保存到所选主题</button><button data-remove-theme>删除所选主题</button></div>
      <p class="preference-status theme-library-status" role="status"></p>
    </section>`;
  const select = host.querySelector('[data-base]');
  for (const [id, theme] of Object.entries(cs)) select.add(new Option(theme.name,id));
  select.value = t.value.theme;
  const fields = host.querySelector('.palette-fields');
  const controls = paletteFields.map(([key, label]) => {
    const row = document.createElement('div');
    row.className = 'palette-field';
    const name = document.createElement('span');
    name.textContent = label;
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.setAttribute('aria-label', label+'颜色选择器');
    const input = document.createElement('input');
    input.maxLength = 7;
    input.spellcheck = false;
    input.setAttribute('aria-label', label+' HEX');
    row.append(name,picker,input);
    fields.append(row);
    picker.oninput = () => {input.value = picker.value; preview()};
    input.oninput = () => {if (hexColor(input.value)) picker.value = input.value; preview()};
    return {key,picker,input};
  });
  const status = host.querySelector('.palette-status');
  const previewBox = host.querySelector('.palette-preview');
  let picture=null, imageData=null, imageRevision=0, imageBusy=false;
  const imageInput=host.querySelector('[aria-label="背景图片文件"]');
  const imageStatus=host.querySelector('[data-image-status]');
  const imageFit=host.querySelector('[data-image-fit]');
  const imageOpacity=host.querySelector('[data-image-opacity]');
  const imageRemove=host.querySelector('[data-image-remove]');
  function updateImageControls() {
    imageFit.value=picture?.fit || 'cover';
    imageOpacity.value=picture?.opacity ?? 30;
    imageFit.disabled=imageOpacity.disabled=imageRemove.disabled=!picture;
    host.querySelector('output').textContent=imageOpacity.value+'%';
  }
  async function loadImage(background) {
    const revision=++imageRevision;
    picture=validateReaderBackground(background);
    imageData=null;
    imageBusy=!!picture;
    updateImageControls();
    preview();
    imageStatus.textContent=picture ? '正在载入图片…' : '';
    if (!picture) return;
    try {
      const data=await readerImageStore('get',picture.id);
      if (revision!==imageRevision) return;
      if (!validEmbeddedReaderImage(data)) throw Error('本机找不到这张背景图片。');
      imageData=data;
      imageStatus.textContent=picture.name;
    } catch (error) {
      if (revision!==imageRevision) return;
      picture=null;
      imageStatus.textContent=error.message;
    } finally {
      if (revision===imageRevision) {
        imageBusy=false;
        updateImageControls();
        preview();
      }
    }
  }
  imageInput.onchange=async()=>{
    const file=imageInput.files[0];
    if (!file) return;
    const revision=++imageRevision;
    imageBusy=true;
    preview();
    imageStatus.textContent='正在处理图片…';
    try {
      const data=await readReaderImage(file);
      if (revision!==imageRevision) return;
      const next={id:crypto.randomUUID(),name:file.name,opacity:Number(imageOpacity.value),fit:imageFit.value};
      await readerImageStore('put',{id:next.id,data});
      if (revision!==imageRevision) return;
      picture=next;
      imageData=data;
      imageStatus.textContent=file.name;
    } catch (error) {
      if (revision===imageRevision) imageStatus.textContent=error.message;
    } finally {
      imageInput.value='';
      if (revision===imageRevision) {
        imageBusy=false;
        updateImageControls();
        preview();
      }
    }
  };
  imageFit.onchange=()=>{picture.fit=imageFit.value;preview()};
  imageOpacity.oninput=()=>{picture.opacity=Number(imageOpacity.value);updateImageControls();preview()};
  imageRemove.onclick=()=>loadImage(null);
  function preview() {
    const colors = validPalette(Object.fromEntries(controls.map(({key,input})=>[key,input.value.trim()])));
    host.querySelector('[data-apply]').disabled = !colors || imageBusy;
    host.querySelector('[data-save-theme]').disabled = !colors || imageBusy;
    host.querySelector('[data-update-theme]').disabled = !colors || imageBusy || !host.querySelector('.theme-library select').value;
    if (!colors) {
      status.textContent = '请输入六位 HEX 色值，例如 #F5F0E6。';
      return null;
    }
    for (const [key, color] of Object.entries(colors)) previewBox.style.setProperty('--preview-'+key,color);
    const imageStyles=readerImageStyles(imageData,picture,colors.bg);
    for (const key of ['--reader-image','--reader-wash','--reader-fit']) {
      previewBox.style.setProperty(key,imageStyles[key] || '');
    }
    const contrast = themeContrast(colors.text, colors.bg);
    const chromeContrast = themeContrast(colors.chromeText, colors.chrome);
    status.textContent = (picture?'底色对比度 ':'正文对比度 ')+contrast+':1 · 工具栏对比度 '+chromeContrast+':1'+
      (contrast < 4.5 || chromeContrast < 4.5 ? ' · 提高文字和背景的对比度更容易阅读' : '');
    return colors;
  }
  function setColors(colors) {
    for (const {key,picker,input} of controls) picker.value = input.value = colors[key];
    preview();
  }
  function baseColors() {
    const theme = cs[select.value];
    const sample = document.createElement('span');
    sample.className = 'theme-'+select.value;
    sample.setAttribute('data-v-f3a9d75d','');
    sample.hidden = true;
    document.body.append(sample);
    const style=getComputedStyle(sample);
    function color(variable,fallback) {
      const value=style.getPropertyValue(variable).trim();
      if (hexColor(value)) return value;
      if (/^#[\da-f]{3}$/i.test(value)) return '#'+[...value.slice(1)].map(char=>char.repeat(2)).join('');
      return fallback;
    }
    const colors={...theme,panel:color('--panel-bg',theme.bg),uiText:color('--panel-text',theme.text),
      chrome:color('--toolbar-bg',theme.bg),chromeText:color('--tb-text',theme.text)};
    sample.remove();
    return colors;
  }
  function getDraft() {
    const palette=preview();
    return palette&&!imageBusy ? {base:select.value,palette,background:picture&&{...picture}} : null;
  }
  function apply(draft,id=null) {
    Yi({theme:draft.base,customTheme:draft.palette,customThemeId:id,
      readerBackground:draft.background,textColor:''});
  }
  select.onchange = () => setColors(baseColors());
  host.querySelector('[data-apply]').onclick = () => {
    const draft=getDraft();
    if (draft) {apply(draft);F('自定义主题已应用')}
  };
  host.querySelector('[data-restore]').onclick = () => {
    Yi({theme:select.value,customTheme:null,customThemeId:null,readerBackground:null});
    setColors(baseColors());
    loadImage(null);
    F('已应用 '+cs[select.value].name);
  };
  setColors(validPalette(t.value.customTheme) || baseColors());
  loadImage(t.value.readerBackground);
  attachThemeLibrary(host,{
    getDraft,
    async load(entry) {
      select.value=entry.base;
      setColors(entry.palette);
      const revision=imageRevision+1;
      await loadImage(entry.background);
      const draft=getDraft();
      if (host.dataset.page!=='theme' || revision!==imageRevision || !draft) return false;
      apply(draft,entry.id);
      return true;
    }
  });
}
