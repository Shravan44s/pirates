/**
 * One input layer for keyboard + mouse, gamepad and touch. Game code reads ACTIONS, never keys.
 *   input.axis.move   (x: right+, y: forward+), -1..1   WASD / left stick / touch stick
 *   input.look        accumulated look delta this frame (radians-ish), mouse / right stick / touch drag
 *   input.down('fire') held?      input.consume('jump') pressed since last consume? (use in fixed())
 * Touch UI writes through setVirtual()/pressVirtual(). Keys can be remapped with bind().
 */
import * as THREE from 'three/webgpu';

export type Action =
  | 'fire' | 'aim' | 'jump' | 'sprint' | 'dodge' | 'crouch' | 'interact' | 'reload' | 'throw'
  | 'fireLeft' | 'fireRight' | 'sailUp' | 'sailDown' | 'spyglass' | 'anchor' | 'board'
  | 'map' | 'pause' | 'inventory' | 'camera' | 'weapon1' | 'weapon2' | 'weapon3' | 'ammoNext' | 'quests'
  // Ashore: 4 the shovel, 5 the long gun, next / previous hand item (land/loadout.ts has the slot order).
  | 'weapon4' | 'weapon5' | 'weaponNext' | 'weaponPrev';

const DEFAULT_KEYS: Record<string, Action[]> = {
  Mouse0: ['fire'], Mouse2: ['aim'],
  Space: ['jump', 'anchor'], ShiftLeft: ['sprint'], ShiftRight: ['sprint'], KeyV: ['dodge'], KeyC: ['crouch'],
  KeyE: ['interact', 'fireRight'], KeyQ: ['fireLeft', 'weaponNext'], KeyR: ['reload', 'ammoNext'], KeyG: ['throw'], KeyF: ['board'],
  KeyZ: ['spyglass'], KeyM: ['map'], KeyJ: ['quests'], Tab: ['inventory'], Escape: ['pause'], KeyP: ['pause'], KeyT: ['camera'],
  Digit1: ['weapon1'], Digit2: ['weapon2'], Digit3: ['weapon3'], Digit4: ['weapon4'], Digit5: ['weapon5'],
  Numpad1: ['weapon1'], Numpad2: ['weapon2'], Numpad3: ['weapon3'], Numpad4: ['weapon4'], Numpad5: ['weapon5'],
};

// Standard gamepad mapping (Xbox names).
const PAD_BUTTONS: Partial<Record<number, Action[]>> = {
  0: ['jump', 'anchor'], 1: ['dodge'], 2: ['interact', 'reload'], 3: ['board', 'weaponNext'],
  4: ['fireLeft', 'throw'], 5: ['fireRight'], 6: ['aim'], 7: ['fire'],
  8: ['map'], 9: ['pause'], 10: ['sprint'], 11: ['crouch', 'camera'], 12: ['sailUp'], 13: ['sailDown'], 14: ['ammoNext', 'weaponPrev'], 15: ['spyglass', 'weaponNext'],
};

export type Device = 'keyboard' | 'gamepad' | 'touch';

export class Input {
  readonly axis = { move: new THREE.Vector2(), look: new THREE.Vector2() };
  /** Look delta gathered since the last frame; read by the camera in update(). Cleared by endFrame(). */
  readonly look = new THREE.Vector2();
  sensitivity = 1;
  invertY = false;
  /** Which device was used last, so the UI can show the right prompts. */
  lastDevice: Device = 'keyboard';
  onDeviceChange?: (d: Device) => void;

  private keys = new Map<string, Action[]>(Object.entries(DEFAULT_KEYS));
  private held = new Set<string>(); // physical codes
  private pressed = new Set<Action>(); // latched presses, cleared on consume
  private virtualHeld = new Set<Action>();
  private virtualMove = new THREE.Vector2();
  private padHeld = new Set<Action>();
  private padMove = new THREE.Vector2();
  private el: HTMLElement | null = null;
  private off: (() => void)[] = [];
  enabled = true;

  attach(el: HTMLElement) {
    this.el = el;
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void, target: Window | HTMLElement = window) => {
      target.addEventListener(t, f as EventListener, { passive: false });
      this.off.push(() => target.removeEventListener(t, f as EventListener));
    };
    on('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      this.setDevice('keyboard');
      this.held.add(e.code);
      for (const a of this.keys.get(e.code) ?? []) this.pressed.add(a);
    });
    on('keyup', (e) => this.held.delete(e.code));
    on('blur', () => { this.held.clear(); this.virtualHeld.clear(); });
    on('mousedown', (e) => {
      if (!this.enabled) return;
      this.setDevice('keyboard');
      const code = `Mouse${e.button}`;
      this.held.add(code);
      for (const a of this.keys.get(code) ?? []) this.pressed.add(a);
    }, el);
    on('mouseup', (e) => this.held.delete(`Mouse${e.button}`));
    on('contextmenu', (e) => e.preventDefault(), el);
    on('mousemove', (e) => {
      if (document.pointerLockElement !== el) return;
      this.look.x += e.movementX * 0.0022 * this.sensitivity;
      this.look.y += e.movementY * 0.0022 * this.sensitivity * (this.invertY ? -1 : 1);
    });
    on('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, el);
  }

  /** Mouse wheel steps since last read (zoom). */
  wheel = 0;

  detach() {
    for (const f of this.off) f();
    this.off = [];
  }

  requestPointerLock() {
    if (this.el && this.lastDevice === 'keyboard' && document.pointerLockElement !== this.el) {
      this.el.requestPointerLock?.()?.catch?.(() => {});
    }
  }

  bind(code: string, actions: Action[]) { this.keys.set(code, actions); }

  down(a: Action) {
    if (!this.enabled) return false;
    if (this.virtualHeld.has(a) || this.padHeld.has(a)) return true;
    for (const code of this.held) if (this.keys.get(code)?.includes(a)) return true;
    return false;
  }

  /** True once per press. Read in fixed(); a press between two steps is never lost. */
  consume(a: Action) {
    if (!this.pressed.has(a)) return false;
    this.pressed.delete(a);
    return this.enabled;
  }

  /** Forget every latched press (a menu was open: presses there must not fire in the game afterwards). */
  clearPresses() { this.pressed.clear(); }

  /** Peek without consuming. */
  wasPressed(a: Action) { return this.pressed.has(a); }

  // ---- touch / on-screen controls ----
  setVirtualMove(x: number, y: number) { this.virtualMove.set(x, y); if (x || y) this.setDevice('touch'); }
  setVirtual(a: Action, held: boolean) {
    if (held) { if (!this.virtualHeld.has(a)) this.pressed.add(a); this.virtualHeld.add(a); this.setDevice('touch'); }
    else this.virtualHeld.delete(a);
  }
  pressVirtual(a: Action) { this.pressed.add(a); this.setDevice('touch'); }
  addLook(dx: number, dy: number) { this.look.x += dx * this.sensitivity; this.look.y += dy * this.sensitivity * (this.invertY ? -1 : 1); }

  /** Call once per drawn frame before the game reads input. */
  poll(dt: number) {
    this.pollPad(dt);
    const k = (c: string) => (this.held.has(c) ? 1 : 0);
    const kx = k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft');
    const ky = k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown');
    const m = this.axis.move;
    m.set(kx, ky);
    if (this.padMove.lengthSq() > m.lengthSq()) m.copy(this.padMove);
    if (this.virtualMove.lengthSq() > m.lengthSq()) m.copy(this.virtualMove);
    if (m.lengthSq() > 1) m.normalize();
    if (!this.enabled) m.set(0, 0);
  }

  /** Call at the end of each drawn frame. */
  endFrame() { this.look.set(0, 0); this.wheel = 0; }

  private padPrev = new Set<number>();
  private pollPad(dt: number) {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = [...pads].find((p) => p && p.connected);
    this.padHeld.clear();
    this.padMove.set(0, 0);
    if (!pad) return;
    const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
    const lx = dz(pad.axes[0] ?? 0), ly = dz(pad.axes[1] ?? 0), rx = dz(pad.axes[2] ?? 0), ry = dz(pad.axes[3] ?? 0);
    if (lx || ly || rx || ry) this.setDevice('gamepad');
    this.padMove.set(lx, -ly);
    this.look.x += rx * 2.6 * dt * this.sensitivity;
    this.look.y += ry * 2.0 * dt * this.sensitivity * (this.invertY ? -1 : 1);
    pad.buttons.forEach((b, i) => {
      const acts = PAD_BUTTONS[i];
      if (!acts) return;
      if (b.pressed) {
        this.setDevice('gamepad');
        for (const a of acts) this.padHeld.add(a);
        if (!this.padPrev.has(i)) for (const a of acts) this.pressed.add(a);
        this.padPrev.add(i);
      } else this.padPrev.delete(i);
    });
  }

  /** Gamepad rumble where the browser supports it. */
  rumble(strength: number, ms: number) {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected) as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } }) | undefined;
    pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 })?.catch?.(() => {});
    if (this.lastDevice === 'touch') navigator.vibrate?.(Math.min(ms, 60));
  }

  private setDevice(d: Device) {
    if (this.lastDevice !== d) { this.lastDevice = d; this.onDeviceChange?.(d); }
  }
}
