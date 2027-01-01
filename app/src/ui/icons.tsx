import type { ReactNode } from "react";
import mark from "../assets/mark.svg";

/** Slab icons: a near-white plate, a grey side, and the accent on the part that acts. */
const P = "var(--plate)", S = "var(--side)", H = "var(--hot)";
const art = {
  move: <><path d="M4 3l13 6-5.6 1.9L9.5 17z" fill={P} /><path d="M9.5 17l1.9-6.1L17 9l1 2-4.4 1.9-1.9 5.3z" fill={S} /><path d="M15 15h6v2h-6zM17 13h2v6h-2z" fill={H} /></>,
  brush: <><path d="M20 3l1.5 1.5L12.5 14 10 11.500z" fill={P} /><path d="M21.500 4.500V7L13 16l-.5-2z" fill={S} /><path d="M9 12.500l2.700 2.700C11.500 19 8 20.500 3 20c2.200-1.500 1.500-3 2.200-5 .7-1.700 2-2.500 3.800-2.500z" fill={H} /></>,
  eraser: <><path d="M13 4l7 7-6 6-7-7z" fill={P} /><path d="M20 11v2.500l-6 6V17z" fill={S} /><path d="M7 10l7 7v2.500H8L3.500 15v-1.500z" fill={H} /></>,
  picker: <><path d="M16 3h3l2 2v3l-3 2-4-4z" fill={P} /><path d="M12.500 7l4.500 4.500-1.400 1.400-4.500-4.500z" fill={S} /><path d="M11.500 9.500l3 3L7 20H4v-3z" fill={H} /></>,
  image: <><path d="M3 4h16v13H3z" fill={P} /><path d="M19 4l2 2v13H5l-2-2h16z" fill={S} /><path d="M5 15l4.500-6 3 4 2-2.500L17 15z" fill="var(--ink-dark)" /><path d="M14 6h3v3h-3z" fill={H} /></>,
  text: <><path d="M4 4h15v4h-5.500v11h-4V8H4z" fill={P} /><path d="M19 4l1.500 1.500V9.500H15V20.500h-4L9.500 19h4V8H19z" fill={S} /><path d="M16 16h5v3h-5z" fill={H} /></>,
  coat: <><path d="M3 4h14v6H3z" fill={P} /><path d="M17 4l2 1.500v6H5L3 10h14z" fill={S} /><path d="M19 7h2.500v7H12v2h-2v-4h9.500z" fill="var(--side)" /><path d="M9 16h4v6H9z" fill={H} /></>,
  undo: <path d="M9 4v4h5a6 6 0 010 12H7v-3h7a3 3 0 000-6H9v4L2.500 9.500z" fill={P} />,
  redo: <path d="M15 4v4h-5a6 6 0 000 12h7v-3h-7a3 3 0 010-6h5v4l6.500-5.500z" fill={P} />,
  eye: <><path d="M12 6c5 0 8.500 3.500 10 6-1.500 2.500-5 6-10 6S3.500 14.500 2 12c1.500-2.500 5-6 10-6z" fill={P} /><circle cx="12" cy="12" r="3" fill="var(--ink-dark)" /></>,
  eyeOff: <path d="M12 6c5 0 8.500 3.500 10 6-1.500 2.500-5 6-10 6S3.500 14.500 2 12c1.500-2.500 5-6 10-6z" fill="none" stroke="var(--side)" strokeWidth="1.500" />,
  lock: <><path d="M5 11h14v9H5z" fill={S} /><path d="M8 11V8a4 4 0 018 0v3" fill="none" stroke="var(--side)" strokeWidth="2" /></>,
  open: <><path d="M5 11h14v9H5z" fill={H} /><path d="M8 11V7a4 4 0 017.500-2" fill="none" stroke="var(--plate)" strokeWidth="2" /></>,
  up: <path d="M12 7l7 8h-4l-3-3.500L9 15H5z" fill={P} />,
  down: <path d="M12 17l7-8h-4l-3 3.500L9 9H5z" fill={P} />,
  copy: <><path d="M8 3h12v12H8z" fill={S} /><path d="M4 8h12v12H4z" fill={P} /></>,
  trash: <><path d="M6 8h12l-1 13H7z" fill={P} /><path d="M4 5h5l1-2h4l1 2h5v2H4z" fill={S} /></>,
  back: <path d="M15 4v5h6v6h-6v5L4 12z" fill={P} />,
  close: <path d="M6.500 4L12 9.500 17.500 4 20 6.500 14.500 12 20 17.500 17.500 20 12 14.500 6.500 20 4 17.500 9.500 12 4 6.500z" fill={P} />,
  check: <path d="M4 12l3-3 3.500 3.500L17.500 5l3 3-10 10.500z" fill="currentColor" />,
  refresh: <><path d="M18.200 8.400A7 7 0 105 12.500" fill="none" stroke="var(--plate)" strokeWidth="3" transform="rotate(20 12 12)" /><path d="M6 15.500A7 7 0 0019 12" fill="none" stroke="var(--side)" strokeWidth="3" /><path d="M20.500 3v8h-8z" fill={H} /></>,
  plus: <path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z" fill={P} />,
  shape: <><path d="M12 3l8 14H4z" fill={P} /><path d="M20 17l1 2.500H5.500L4 17z" fill={S} /><path d="M12 9l3.200 5.600H8.800z" fill={H} /></>,
  camo: <><path d="M3 4h16v13H3z" fill={P} /><path d="M19 4l2 2v13H5l-2-2h16z" fill={S} /><path d="M3 4h6l3 5-4 4-5-2z" fill="var(--ink-dark)" /><path d="M13 11l6-3v9h-8z" fill={H} /></>,
  help: <><path d="M4 3h16v14h-6l-4 4v-4H4z" fill={P} /><path d="M9 7h6v4h-2v1h-2V9.500h2V9H9zM11 13h2v2h-2z" fill="var(--ink-dark)" /></>,
  dice: <><path d="M4 4h13v13H4z" fill={P} /><path d="M17 4l3 3v13H7l-3-3h13z" fill={S} /><path d="M6.500 6.500h2.500v2.500H6.500zM12 12h2.500v2.500H12z" fill={H} /></>,
  chevron: <path d="M15.500 3.500l3 3L13 12l5.500 5.500-3 3L7 12z" fill={P} />,
  chevrons: <><path d="M12 4l9 6v3l-9-6-9 6v-3z" fill={P} /><path d="M12 11l9 6v3l-9-6-9 6v-3z" fill={S} /></>,
  like: <><path d="M9 10l4-8 2.500 1.500-1 5.500H21l-2 11H9z" fill={P} /><path d="M3 10h4.500v10H3z" fill={S} /></>,
  download: <><path d="M10 3h4v8h4.500L12 17.500 5.500 11H10z" fill={P} /><path d="M4 18.500h16V21H4z" fill={S} /></>,
  outside: <><path d="M4 5h7v3H7v9h9v-4h3v7H4z" fill={S} /><path d="M13 3h8v8l-3-3-5.500 5.500-2-2L16 6z" fill={P} /></>,
  star: <path d="M12 2.500l2.900 6.300 6.900.8-5.100 4.700 1.400 6.800L12 17.700 5.900 21.100l1.400-6.800L2.200 9.600l6.900-.8z" fill="none" stroke="var(--side)" strokeWidth="1.700" />,
  starOn: <path d="M12 2.500l2.900 6.300 6.900.8-5.100 4.700 1.400 6.800L12 17.700 5.900 21.100l1.400-6.800L2.200 9.600l6.900-.8z" fill={H} />,
  name: <><path d="M3 5h11v3.200H10.200V19H6.800V8.200H3z" fill={P} /><path d="M14 11h7v3h-2.200v5h-2.700v-5H14z" fill={H} /></>,
  wheels: <><path d="M10.500 2h3v9h-3z" fill={S} /><path d="M12 10a6 6 0 110 12 6 6 0 010-12z" fill={P} /><circle cx="12" cy="16" r="2.400" fill={H} /></>,
  turning: <><path d="M12 5c5.500 0 10 2.700 10 6s-3.400 5.300-8 5.900v-3c3-.5 5-1.600 5-2.900 0-1.700-3.200-3-7-3s-7 1.300-7 3c0 1 1.100 1.900 2.900 2.400v3.100C4.400 15.700 2 13.500 2 11c0-3.300 4.500-6 10-6z" fill={P} /><path d="M7.500 11.500l6 4-6 5z" fill={H} /></>,
  light: <><path d="M12 7a5 5 0 110 10 5 5 0 010-10z" fill={P} /><path d="M11 1.500h2v3.500h-2zM11 19h2v3.500h-2zM1.500 11H5v2H1.500zM19 11h3.500v2H19zM4 5.400L5.400 4l2.500 2.500-1.400 1.400zM16.100 17.500l1.400-1.400L20 18.600 18.600 20zM4 18.600l2.500-2.500 1.400 1.400L5.400 20zM16.100 6.500L18.600 4 20 5.400l-2.500 2.500z" fill={H} /></>,
  snow: <><path d="M11 2h2v20h-2z" fill={P} /><path d="M3.800 6.200l1-1.700 15.400 13.300-1 1.700zM19.200 4.500l1 1.700L4.800 19.500l-1-1.700z" fill={P} /><path d="M12 9.500l2.500 2.500-2.500 2.500L9.500 12z" fill={H} /></>,
  folder: <><path d="M3 5h7l2 2.5h9V10H3z" fill={S} /><path d="M3 9.500h18V20H3z" fill={P} /><path d="M3 17.500h18V20H3z" fill={H} /></>,
  camera: <><path d="M3 7h4l1.500-2.500h7L17 7h4v12H3z" fill={P} /><path d="M3 17h18v3H3z" fill={S} /><circle cx="12" cy="12.500" r="4" fill="var(--ink-dark)" /><circle cx="12" cy="12.500" r="2" fill={H} /></>,
  flipUp: <><path d="M4 10h16V2z" fill={P} /><path d="M4 14h16v8z" fill={H} /></>,
  across: <><path d="M3 5h7v14H3z" fill={P} /><path d="M14 5h7v14h-7z" fill={S} /><path d="M9 10.500h5V8l4.500 4-4.500 4v-2.500H9z" fill={H} /></>,
  tape: <><path d="M4 3h13v15H4z" fill={P} /><path d="M17 3l2.500 2v15H6.500L4 18h13z" fill={S} /><path d="M6 13l3.500-4.500 2.500 3L13.500 10l2 3v3H6z" fill="var(--ink-dark)" /><path d="M1.500 6.500l6-5L9.500 4l-6 5zM13.500 20l6-5 2 2.500-6 5z" fill={H} /></>,
  flip: <><path d="M10 4v16H2z" fill={P} /><path d="M14 4v16h8z" fill={H} /></>,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof art;

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{art[name]}</svg>
);

/** A painter's palette with the brush lying across it, in one colour, for the one button everything starts from. */
export const Palette = () => (
  <svg className="palette-art" viewBox="0 0 32 32" aria-hidden="true">
    <mask id="palette-gaps"><rect width="32" height="32" fill="#fff" /><circle cx="6.9" cy="18.4" r="2.1" /><circle cx="7.7" cy="12.1" r="2.1" /><circle cx="12.600" cy="8" r="2.1" /><circle cx="18.9" cy="8" r="2.1" />
      <path d="M29.200 3.300 20.600 15.100M20.400 15.300c-2.400-.3-4.200 1-4.700 3.300-.3 1.200-.8 2-2.100 2.500 3.800 1.300 7.700 0 8.300-3.700z" stroke="#000" strokeWidth="4.400" strokeLinejoin="round" strokeLinecap="round" /></mask>
    <path mask="url(#palette-gaps)" fill="currentColor" d="M15 3.200C7.200 3.200 1 8.800 1 16.200c0 7.400 6 13.100 13.700 13.100 2.700 0 4.200-1.500 3.800-3.600-.5-2.400 1-4 3.400-4h3.200c3.500 0 5.500-2.400 5.500-5.600C30.600 8.600 23.500 3.200 15 3.200z" />
    <path fill="currentColor" d="M28 2.100c.7-.9 1.800-1.100 2.500-.5.700.5.800 1.600.1 2.500l-8.100 11.700-2.700-2zM19 14.800l2.800 2.100c-.1 3.900-3.600 6.200-8.900 4.700 1.700-.7 2-1.700 2.200-3.100.4-2.400 1.900-3.700 3.900-3.700z" />
  </svg>
);

/** The mark: an F/A-18 from the front left. src-tauri/icons/make/icon.py makes the app's icon from the same drawing. */
export const Mark = () => <img className="mark" src={mark} width={54} height={22} alt="" draggable={false} />;
