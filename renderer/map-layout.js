import {icon} from './studio-icons.js';

export function mountMapLayout(){
 const $=id=>document.getElementById(id);
 const move=(parent,...nodes)=>nodes.forEach(n=>parent.append(typeof n==='string'?$(n):n));
 const button=(id,key,title,caption='')=>`<button id="${id}" title="${title}" aria-label="${title}">${icon(key)}${caption}</button>`;

  const page=$('page-device-track'),id='track';
  page.classList.add('mapPage');
  page.insertAdjacentHTML('afterbegin',`<div class="mapHeading"><h2>设备轨迹</h2>
    <select id="track-target" aria-label="选择轨迹设备"><option value="">全部设备</option></select><small>局部米制坐标</small><span class="mapPush"></span>
    ${button('fit-top','aim','适应窗口','适应窗口')}
   </div><div class="mapShell"><div class="mapTools"><span class="mapPush"></span></div>
   <div class="mapBody"><div class="mapStack"></div></div>
   <div class="mapFooter"></div></div>`);
  const heading=page.querySelector('.mapHeading'),shell=page.querySelector('.mapShell'),tools=shell.querySelector('.mapTools'),plot=shell.querySelector('.mapBody'),stack=plot.querySelector('.mapStack'),foot=shell.querySelector('.mapFooter');
  tools.insertAdjacentHTML('beforeend',button(id+'-full','expand','全屏'));
  const fullscreen=$(id+'-full');
  fullscreen.onclick=()=>{shell.classList.toggle('expanded');window.dispatchEvent(new Event('resize'))};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&shell.classList.contains('expanded'))fullscreen.click()});

   move(heading,'clear-visible');
   $('clear-visible').innerHTML=icon('undo')+'清空轨迹';
   $('fit-top').onclick=()=>$('track-fit').click();
   tools.prepend($('track-chips'));
   $('track-panel').querySelector('.track-panel-head').after($('track-window-toggle'));
   fullscreen.before($('track-replay'),$('track-panel-toggle'));
   plot.prepend($('track-canvas'));move(plot,page.querySelector('.track-compass'),page.querySelector('.track-scale'),'track-tooltip','track-panel');
   move(stack,'track-zoom-in','track-zoom-out','track-fit');
   foot.innerHTML=icon('route')+'<span id="track-current">00:00</span><input type="range" id="track-seek" aria-label="轨迹时间" min="0" max="1000" value="1000"><span id="track-total">00:00</span>';
   $('track-zoom-label').remove();
   page.querySelectorAll('.track-hud').forEach(el=>el.remove());
}
