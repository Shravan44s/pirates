/**
 * A bare-bones sea HUD for the benches (the real one is React, on the website): throttle, speed, hull, reload per
 * side, chasers, the locked target, hit markers, letterbox bars for cinematic shots. Reads the same hud store.
 */
import { hud } from '@game/ui-bridge/store';

export function seaHud() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;pointer-events:none;font:600 14px Georgia,serif;color:#f4e6c4;text-shadow:0 1px 3px #000';
  el.innerHTML = `
    <div data-k="bars" style="position:absolute;left:0;right:0;top:0;height:0;background:#000;transition:height .4s"></div>
    <div data-k="bars2" style="position:absolute;left:0;right:0;bottom:0;height:0;background:#000;transition:height .4s"></div>
    <div data-k="ship" style="position:absolute;left:24px;bottom:22px;width:280px"></div>
    <div data-k="target" style="position:absolute;left:50%;top:18px;transform:translateX(-50%);text-align:center;width:340px"></div>
    <div data-k="hazard" style="position:absolute;left:50%;top:28%;transform:translateX(-50%);font-size:26px;color:#ffcf70;letter-spacing:.04em"></div>
    <div data-k="boss" style="position:absolute;left:50%;bottom:26px;transform:translateX(-50%);width:420px;text-align:center"></div>
    <div data-k="hit" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(45deg);font:900 44px sans-serif;color:#fff;opacity:0;transition:opacity .25s">+</div>`;
  document.body.appendChild(el);
  const q = (k: string) => el.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
  const bar = (label: string, v: number, color: string) =>
    `<div style="display:flex;gap:8px;align-items:center;margin:3px 0"><span style="width:62px">${label}</span><div style="flex:1;height:9px;background:#0008;border:1px solid #f4e6c455"><div style="width:${Math.round(v * 100)}%;height:100%;background:${v >= 1 ? color : '#8a7a5a'}"></div></div></div>`;
  let lastHit = 0;
  const tick = () => {
    const h = hud.get();
    const s = h.ship;
    q('bars').style.height = q('bars2').style.height = h.cinematic ? '9vh' : '0';
    q('ship').innerHTML = `<div style="font-size:20px">${s.name} · ${s.speedKnots.toFixed(0)} kn</div>`
      + bar('Sails', s.throttle ?? s.sailLevel / 3, '#e8d7a8') + bar('Hull', s.hull / s.maxHull, '#7fd17f')
      + bar('Port Q', s.leftReady, '#ffb347') + bar('Stbd E', s.rightReady, '#ffb347') + bar('Bow F', s.chaserReady ?? 1, '#ffb347');
    const t = h.shipTarget;
    q('target').innerHTML = t ? `<div style="font-size:18px">${t.name} <span style="opacity:.7">${t.dist} m · ${t.side === 'ahead' ? 'ahead (F)' : t.side === 'left' ? 'to port (Q)' : 'to starboard (E)'}</span></div>`
      + `<div style="height:8px;background:#0008;border:1px solid #f4e6c455;margin-top:4px"><div style="width:${Math.round((t.hull / t.maxHull) * 100)}%;height:100%;background:#d84a3a"></div></div>` : '';
    q('hazard').textContent = h.hazard ? h.hazard.text : '';
    const b = h.boss;
    q('boss').innerHTML = b ? `<div style="font-size:18px;font-style:italic">${b.name}</div><div style="height:10px;background:#0008;border:1px solid #ffcf7088;margin-top:4px"><div style="width:${Math.round((b.hp / b.maxHp) * 100)}%;height:100%;background:#b8342a"></div></div>` : '';
    const m = h.hitMarker;
    if (m && m.id !== lastHit) {
      lastHit = m.id;
      const hit = q('hit');
      hit.style.color = m.crit ? '#ffa030' : '#fff';
      hit.style.opacity = '1';
      setTimeout(() => { hit.style.opacity = '0'; }, 120);
    }
  };
  const id = setInterval(tick, 100);
  return () => { clearInterval(id); el.remove(); };
}
