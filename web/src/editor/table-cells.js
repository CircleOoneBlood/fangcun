// Change only the addressed cell in the authoritative Markdown document.
// Table rows cannot contain literal newlines or unescaped pipe separators.
export function tableCellText(value) {
  return value.replace(/\r\n?|\n/g, '<br>').replace(/(\\*)\|/g, (match, slashes) =>
    slashes.length % 2 ? match : slashes + '\\|');
}

export function tableCellChange(source, block, row, column, value) {
  const cell = block.tableCells.find(cell => cell.row === row && cell.column === column);
  const insert = tableCellText(value);
  if (cell) return source.slice(cell.from, cell.to) === insert ? null : {from: cell.from, to: cell.to, insert};
  // GFM renders missing trailing cells too. Materialize those cells only when
  // edited, without changing the header's separator/alignment row.
  const line = block.tableRows?.[row];
  if (!line || column >= block.tableColumns) return null;
  const cells = Array.from({length: block.tableColumns}, (_, index) => {
    const range = block.tableCells.find(cell => cell.row === row && cell.column === index);
    return index === column ? insert : range ? source.slice(range.from, range.to) : '';
  });
  return {from: line.from, to: line.to, insert: '| ' + cells.join(' | ') + ' |'};
}
