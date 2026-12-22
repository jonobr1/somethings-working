/**
 * The same box reserves the picture in the graph and in the HTML, even
 * before a poster loads. Center square films within the reading column.
 * @param {import('./graph').Media} frame
 * @param {number} column
 */
export function mediaSize(frame, column) {
  const width = frame.width === frame.height ? Math.min(column, 450) : column;
  return { width, rows: Math.ceil(width * frame.height / frame.width / 30) };
}
