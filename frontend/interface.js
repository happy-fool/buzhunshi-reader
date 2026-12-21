const navigationIcons = {
  '阅读设置': 'M3 5c4-1 6 0 9 2 3-2 5-3 9-2v13c-4-1-6 0-9 2-3-2-5-3-9-2z M12 7v13',
  '分章规则': 'M4 5h14 M7 10h13 M7 15h10 M4 20h14',
  '编码': 'm8 7-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
  '文本处理': 'M3 5h13 M3 10h9 M3 15h5 M12 19l1-4 6-6 3 3-6 6z',
  '标注管理': 'M6 3h12v18l-6-4-6 4z M9 8h6',
  '阅读交互': 'm5 3 14 10-7 1-3 7z',
  '电子书': 'M3 5h7l2 2h9v12H3z M8 11h8 M8 15h6',
  '工具栏': 'M3 5h18v14H3z M7 9v6 M12 9v6 M17 9v6',
  '主题': 'M12 3a9 9 0 0 0 0 18h2a2 2 0 0 0 1.5-3.3 1.5 1.5 0 0 1 1.2-2.5H19a2 2 0 0 0 2-2A9 9 0 0 0 12 3z M7 11h.1 M10 7h.1 M15 7h.1 M18 11h.1',
  '配置': 'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5',
  '快捷键': 'M3 6h18v12H3z M7 10h.1 M12 10h.1 M17 10h.1 M8 14h8',
  '检查更新': 'M21 12a9 9 0 1 1-2.64-6.36 M21 3v6h-6 M12 8v5l3 2'
};

const readerToolbarIcons = {
  '返回主页':'m3 10 9-7 9 7 M5 9v12h14V9 M10 21v-7h4v7',
  '打开文件':'M3 17V6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2 M3 19h16l2-8H6z',
  '关于':'M12 11v6 M12 7h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
  '翻页优化':'M3 4h18 M3 20h18 M7 8h10 M7 12h8 M7 16h10',
  '书签与标注':navigationIcons['标注管理'],
  '文本处理':navigationIcons['文本处理'],
  '点击区域设置':'M3 3h18v18H3z M9 3v18 M15 3v18 M3 9h18 M3 15h18',
  '连续滚动':'M5 5h10 M5 10h10 M5 15h10 M19 8v12m-3-3 3 3 3-3',
  '文档视图':'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  '滚动速度':'M4 16a8 8 0 1 1 16 0 M12 16l4-5 M7 19h10'
};

function refreshReaderIcons() {
  for (const button of document.querySelectorAll('.toolbar .icon-btn:not([data-reader-icon])')) {
    const name = button.closest('[data-suite-id]')?.dataset.suiteId || button.title;
    const pathData = readerToolbarIcons[name];
    const svg = button.querySelector('svg');
    if (!pathData || !svg) continue;
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d',pathData);
    svg.replaceChildren(path);
    svg.setAttribute('stroke-width','1.65');
    svg.setAttribute('stroke-linecap','round');
    svg.setAttribute('stroke-linejoin','round');
    svg.setAttribute('aria-hidden','true');
    button.dataset.readerIcon = name;
  }
}

function mountReaderDialog(dialog, host) {
  if (host instanceof HTMLElement && host.classList.contains('suite-host')) {
    dialog.classList.add('suite-embedded');
    dialog.setAttribute('open', '');
    host.append(dialog);
    dialog.querySelector('[data-do="close"],[data-a="close"]').hidden = true;
  } else {
    document.body.append(dialog);
    dialog.showModal();
  }
}

function decorateSettings(panel) {
  const header = panel.querySelector('.panel-header');
  const tabs = header.querySelector('.panel-tabs');
  const heading = document.createElement('h2');
  heading.className = 'preferences-heading';
  const section = document.createElement('span');
  section.className = 'preferences-label';
  section.textContent = '偏好设置';
  header.prepend(section, heading);
  const buttons = [...tabs.querySelectorAll('button')];
  function select(button) {
    heading.textContent = button.textContent;
    infRulePreviewOpen.value = button.textContent === '分章规则';
    for (const item of buttons) {
      if (item === button) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }
  for (const button of buttons) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(icon.namespaceURI, 'path');
    path.setAttribute('d', navigationIcons[button.textContent]);
    icon.append(path);
    button.prepend(icon);
    button.addEventListener('click', () => select(button));
  }
  select(buttons.find(button => button.classList.contains('active')) || buttons[0]);
}

function animateReaderSettingsPage(element) {
  if (typeof uiSyncAllSliders === 'function') uiSyncAllSliders(element);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  element.getAnimations().forEach(animation=>animation.cancel());
  element.animate([{opacity:0.45,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],
    {duration:200,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
}
