// A Markdown comment travels with the table when copied, moved or exported.
export function attachTableSizes(tree) {
  for (let i = tree.children.length - 1; i > 0; i--) {
    const table = tree.children[i], marker = tree.children[i - 1];
    if (table.type !== 'table' || marker.type !== 'html') continue;
    const match = /^<!-- fangcun-table (\{[^\n]*\}) -->$/.exec(marker.value);
    if (!match) continue;
    let saved;
    try { saved = JSON.parse(match[1]); } catch { continue; }
    if (!saved || typeof saved !== 'object') continue;
    const valid = n => Number.isInteger(n) && n > 0 && n <= 10000;
    const columns = Array.isArray(saved.columns) && saved.columns.length === table.align.length && saved.columns.every(valid) ? saved.columns : undefined;
    const rows = Array.isArray(saved.rows) ? saved.rows.slice(0, table.children.length).map(n => valid(n) ? n : null) : undefined;
    table.tableSizes = {columns, rows};
    table.tableStart = table.position.start.offset;
    table.position = {...table.position, start: marker.position.start};
    tree.children.splice(i - 1, 1);
    if (columns) {
      table.data = {hProperties: {style: 'table-layout:fixed;width:' + columns.reduce((a,b)=>a+b,0) + 'px'}};
      table.children[0].children.forEach((cell, j) => {
        cell.data = {hProperties: {style: 'width:' + columns[j] + 'px'}};
      });
    }
    rows?.forEach((height, j) => {
      if (height) table.children[j].data = {hProperties: {style: 'height:' + height + 'px'}};
    });
  }
}
