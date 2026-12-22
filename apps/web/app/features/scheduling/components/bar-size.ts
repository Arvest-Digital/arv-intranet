// A bar's size on every schedule grid (owner, 2026-12-17 on the day timeline; 2026-12-19 on the
// weeks board and the days): a 48 px lane holds a 48 px button with a 36 px coloured face, centred,
// so a bar is as easy to grab as it is to read. Labels, drag frames, handles, outlines and logged
// time line up with the face.

/** A block's lane height and the gap above it, in px: lanes stack bars that share time. */
export const LANE = 48;
export const LANE_GAP = 0;
/** The coloured block inside a lane's 48 px button: 36 px, centred. */
export const FACE = 36;
export const FACE_INSET = (LANE - FACE) / 2;
