// Fangcun defaults. Source-level Mermaid configuration and class styles still
// take precedence; graph content, shapes and connections are never rewritten.
export function diagramConfig(fontFamily) {
  return {
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    theme: 'base', layout: 'elk', fontFamily, htmlLabels: false,
    maxTextSize: 50000, maxEdges: 500,
    themeVariables: {
      fontFamily, fontSize: '15px', background: 'transparent',
      primaryColor: '#f4f5f4', primaryTextColor: '#303932', primaryBorderColor: '#d9dfda',
      secondaryColor: '#eef3ef', tertiaryColor: '#fafbf9',
      lineColor: '#828d85', textColor: '#303932',
      mainBkg: '#f4f5f4', nodeBorder: '#d9dfda',
      clusterBkg: '#fafbf9', clusterBorder: '#dce2dd', edgeLabelBackground: '#fefefe',
      actorBkg: '#f4f5f4', actorBorder: '#d9dfda', actorTextColor: '#303932',
      actorLineColor: '#b9c2bb', signalColor: '#828d85', signalTextColor: '#303932',
    },
    flowchart: {htmlLabels: false, useMaxWidth: false, padding: 18,
      nodeSpacing: 36, rankSpacing: 48, wrappingWidth: 320, curve: 'rounded'},
    sequence: {useMaxWidth: false},
    elk: {mergeEdges: false, nodePlacementStrategy: 'BRANDES_KOEPF',
      considerModelOrder: 'NODES_AND_EDGES'},
    themeCSS: `
      .node rect { rx: 12px; ry: 12px; }
      .node .label-container { stroke-width: 1px; }
      .flowchart-link { stroke-width: 1px; stroke-linecap: round; stroke-linejoin: round; }
      .edgeLabel rect { rx: 4px; ry: 4px; }
    `,
  };
}
