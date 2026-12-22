// @ts-check
// The one set of verdict marks: a disc in the verdict's colour with its sign cut into it. The page, the Jira surfaces and
// the map's canvas all draw these paths, so a verdict has the same shape everywhere. A 16-unit box, strokes of MARK_STROKE.
export const MARK_STROKE = 1.8;
/** @type {Readonly<Record<'built' | 'contradicted' | 'real' | 'unclear', string>>} */
export const MARKS = Object.freeze({
  built: 'M3.8 8.4 L6.8 11.3 L12.2 5',
  contradicted: 'M4 6.2 H12 M4 9.8 H12 M10.4 3.4 L5.6 12.6',
  real: 'M8 4.4 A3.6 3.6 0 1 0 8 11.6 A3.6 3.6 0 1 0 8 4.4',
  unclear: 'M5.8 6.2 A2.2 2.2 0 1 1 8 8.5 V9.4 M8 12.2 V12.4',
});
