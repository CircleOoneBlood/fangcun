import {attachTableSizes} from './table-sizes.js';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

export const isCellBreak = node => node.type === 'html' && /^<br\s*\/?>$/i.test(node.value);

// Interpret only a bare break inside a GFM cell. Other HTML remains escaped.
function tableLineBreaks() {
  return tree => {
    attachTableSizes(tree);
    function visit(node, inCell) {
      if (inCell && isCellBreak(node)) {
        node.type = 'break';
        delete node.value;
      }
      for (const child of node.children || []) visit(child, inCell || node.type === 'tableCell');
    }
    visit(tree, false);
  };
}

export const markdownPlugins=[remarkGfm,remarkMath,tableLineBreaks];
