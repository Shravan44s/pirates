import type { Action } from '@game/core/input';
import { Icon } from './Icon';

/** Keyboard keys per action; mirrors DEFAULT_KEYS in game/src/core/input.ts. */
export const KEY_LABEL: Record<Action, string> = {
  fire: 'LMB', aim: 'RMB', jump: 'Space', sprint: 'Shift', dodge: 'V', crouch: 'C', interact: 'E', reload: 'R', throw: 'G',
  fireLeft: 'Q', fireRight: 'E', sailUp: 'W', sailDown: 'S', spyglass: 'Z', anchor: 'Space', board: 'F', map: 'M', pause: 'Esc',
  inventory: 'Tab', camera: 'T', weapon1: '1', weapon2: '2', weapon3: '3', ammoNext: 'R', quests: 'J',
  weapon4: '4', weapon5: '5', weaponNext: 'Q', weaponPrev: '',
};

/** Standard gamepad buttons per action (Xbox names); mirrors PAD_BUTTONS in input.ts. */
export const PAD_LABEL: Record<Action, string> = {
  jump: 'A', anchor: 'A', dodge: 'B', interact: 'X', reload: 'X', board: 'Y', weapon1: 'Y', fireLeft: 'LB', throw: 'LB', fireRight: 'RB',
  aim: 'LT', fire: 'RT', map: 'View', pause: 'Menu', sprint: 'LS', crouch: 'RS', camera: 'RS', sailUp: 'Up', sailDown: 'Down',
  ammoNext: 'Left', spyglass: 'Right', weapon2: 'Y', weapon3: 'Y', inventory: 'View', quests: 'View',
  weapon4: 'Y', weapon5: 'Y', weaponNext: 'Y', weaponPrev: 'Left',
};

/** Icons used on the touch buttons and in touch prompts. */
export const TOUCH_ICON: Record<Action, string> = {
  fire: 'cutlass', aim: 'block', jump: 'jump', sprint: 'wind', dodge: 'dodge', crouch: 'chevron', interact: 'hand', reload: 'round', throw: 'bomb',
  fireLeft: 'cannon', fireRight: 'cannon', sailUp: 'sailUp', sailDown: 'sailDown', spyglass: 'spyglass', anchor: 'anchor', board: 'swords',
  map: 'map', pause: 'pause', inventory: 'chest', camera: 'eye', weapon1: 'cutlass', weapon2: 'pistol', weapon3: 'bomb', ammoNext: 'round', quests: 'map',
  weapon4: 'shovel', weapon5: 'musket', weaponNext: 'swords', weaponPrev: 'swords',
};

const PAD_COLOR: Record<string, string> = { A: '#5cc26b', B: '#e0574a', X: '#4b8fe0', Y: '#e8c14a' };

/** A drawn key cap. */
export function KeyCap({ label, size = 'md' }: { label: string; size?: 'sm' | 'md' | 'lg' }) {
  const h = size === 'sm' ? 22 : size === 'lg' ? 40 : 28;
  const mouse = label === 'LMB' || label === 'RMB';
  if (mouse) {
    return (
      <span className="inline-grid place-items-center" style={{ height: h, width: h * 0.78 }} aria-label={label === 'LMB' ? 'Left mouse button' : 'Right mouse button'}>
        <svg viewBox="0 0 20 28" className="h-full w-full">
          <rect x="1.5" y="1.5" width="17" height="25" rx="8.5" fill="rgba(241,228,198,.08)" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 1.5v10M1.5 11.5h17" stroke="currentColor" strokeWidth="1.2" opacity=".6" />
          <path d={label === 'LMB' ? 'M10 2 V11 H2 V10 A8 8 0 0 1 10 2Z' : 'M10 2 V11 H18 V10 A8 8 0 0 0 10 2Z'} fill="var(--color-gold)" />
        </svg>
      </span>
    );
  }
  return (
    <kbd
      className="inline-flex items-center justify-center rounded-[7px] border border-parchment/35 bg-gradient-to-b from-[#2a2f36] to-[#15191e] px-[0.5em] font-sans font-bold text-parchment shadow-[0_2px_0_rgba(0,0,0,.6),inset_0_1px_0_rgba(255,255,255,.12)]"
      style={{ height: h, minWidth: h, fontSize: h * 0.42 }}
    >
      {label}
    </kbd>
  );
}

/** A drawn gamepad button. */
export function PadButton({ label, size = 28 }: { label: string; size?: number }) {
  const face = PAD_COLOR[label];
  if (face) {
    return (
      <span
        className="inline-grid place-items-center rounded-full font-sans font-extrabold shadow-[0_2px_0_rgba(0,0,0,.55)]"
        style={{ width: size, height: size, fontSize: size * 0.48, color: face, background: 'radial-gradient(circle at 40% 30%, #3a3f47, #15181c)', boxShadow: `inset 0 0 0 1.5px ${face}88, 0 2px 0 rgba(0,0,0,.55)` }}
      >
        {label}
      </span>
    );
  }
  const dpad = ['Up', 'Down', 'Left', 'Right'].includes(label);
  if (dpad) {
    const rot = { Up: 0, Right: 90, Down: 180, Left: 270 }[label as 'Up'];
    return (
      <span className="inline-grid place-items-center" style={{ width: size, height: size }} aria-label={`D-pad ${label}`}>
        <svg viewBox="0 0 24 24" className="h-full w-full">
          <path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" fill="#1b1f24" stroke="rgba(241,228,198,.45)" strokeWidth="1.2" />
          <path d="M12 4.5l2.5 3h-5z" fill="var(--color-gold)" transform={`rotate(${rot} 12 12)`} />
        </svg>
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center justify-center rounded-md border border-parchment/35 bg-gradient-to-b from-[#2a2f36] to-[#15191e] px-[0.45em] font-sans font-extrabold text-parchment shadow-[0_2px_0_rgba(0,0,0,.6)]"
      style={{ height: size * 0.86, minWidth: size * 1.2, fontSize: size * 0.38, borderRadius: label.length === 2 && label[1] === 'T' ? `${size * 0.5}px ${size * 0.5}px 6px 6px` : undefined }}
    >
      {label}
    </span>
  );
}

/** A touch button in miniature. */
export function TouchGlyph({ icon, size = 30 }: { icon: string; size?: number }) {
  return (
    <span className="inline-grid place-items-center rounded-full border border-parchment/50 bg-black/40 text-parchment" style={{ width: size, height: size }}>
      <Icon name={icon} size={size * 0.56} />
    </span>
  );
}

/** The right prompt glyph for an action on the device in use. */
export function ActionGlyph({ action, device, size = 28 }: { action: Action; device: 'keyboard' | 'gamepad' | 'touch'; size?: number }) {
  if (device === 'gamepad') return <PadButton label={PAD_LABEL[action]} size={size} />;
  if (device === 'touch') return <TouchGlyph icon={TOUCH_ICON[action]} size={size} />;
  return <KeyCap label={KEY_LABEL[action]} size={size >= 36 ? 'lg' : size <= 22 ? 'sm' : 'md'} />;
}
