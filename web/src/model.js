export const COLS = 24;
export const PAGE_WIDTH = 800;
export const CELL_WIDTH = PAGE_WIDTH / COLS;
export const ROW_HEIGHT = 12;
export const GAP = 10;
export const uid = () => crypto.randomUUID();
export const rect = b => ({x:b.col*CELL_WIDTH, y:b.row*ROW_HEIGHT, width:b.w*CELL_WIDTH-GAP, height:b.h*ROW_HEIGHT});
export const overlaps = (a,b) => a.col < b.col+b.w && a.col+a.w > b.col && a.row < b.row+b.h+1 && a.row+a.h+1 > b.row;
export function placeBlock(blocks,id,col,row) {
  const original = blocks.find(b=>b.id===id);
  const moved = {...original, col:Math.max(0,Math.min(COLS-original.w,col)),row:Math.max(0,row)};
  const hit = blocks.find(b=>b.id!==id && overlaps(moved,b));
  const others=blocks.filter(b=>b.id!==id).map(b=>({...b})).sort((a,b)=>a.row-b.row||a.col-b.col);
  const placed=[moved];
  for(const b of others) {
    let collisions=placed.filter(p=>overlaps(b,p));
    while(collisions.length) {
      if(b.locked)return {blocks,kind:'位置已锁定'};
      b.row=Math.max(...collisions.map(p=>p.row+p.h+1));
      collisions=placed.filter(p=>overlaps(b,p));
    }
    placed.push(b);
  }
  return {blocks:blocks.map(b=>placed.find(p=>p.id===b.id)),kind:hit?'移入并让位':'移动到这里'};
}
export const noteHeight = blocks => Math.max(300,...blocks.map(b=>(b.row+b.h)*ROW_HEIGHT));
export function resizeBlock(blocks,id,edge,dx,dy,{snap=true,minRows=undefined,constrain=undefined}={}) {
  const b=blocks.find(item=>item.id===id);
  const align=snap?Math.round:value=>value;
  let left=b.col,right=b.col+b.w,top=b.row,bottom=b.row+b.h;
  if(b.type==='image'){
    if(edge!=='se')return blocks;
    const {width,height}=rect(b);
    const scale=1+(dx*width+dy*height)/(width*width+height*height);
    const minWidth=Math.min(b.w,Math.max(6,(width*8/b.h+GAP)/CELL_WIDTH));
    const columns=Math.max(minWidth,Math.min(COLS-left,align((width*scale+GAP)/CELL_WIDTH)));
    right=left+columns;
    bottom=top+b.h*(columns*CELL_WIDTH-GAP)/width;
  }else{
    if(edge.includes('w'))left=Math.max(0,Math.min(right-6,align(b.col+dx/CELL_WIDTH)));
    if(edge.includes('e'))right=Math.min(COLS,Math.max(left+6,align(b.col+b.w+dx/CELL_WIDTH)));
    const floor=Math.max(8,minRows?.((right-left)*CELL_WIDTH-GAP)??0);
    if(edge.includes('n'))top=Math.max(0,Math.min(bottom-floor,align(b.row+dy/ROW_HEIGHT)));
    if(edge.includes('s'))bottom=align(b.row+b.h+dy/ROW_HEIGHT);
    bottom=Math.max(bottom,top+floor);
  }
  const resized={...b,col:left,row:top,w:right-left,h:bottom-top};
  if(constrain)return constrain(blocks,b,resized,edge,minRows);
  const result=placeBlock(blocks.map(item=>item.id===id?resized:item),id,left,top);
  return result.kind==='位置已锁定'?blocks:result.blocks;
}
export const sampleNotes = [{id:'math',title:'二元函数',pages:[
 {id:'page1',title:'从平面到曲面',blocks:[
  {id:'title1',type:'title',col:0,row:0,w:24,h:13,source:'从平面到曲面',subtitle:'用两个坐标，描述一个高度。\n让文字、公式与图像，在同一页自然排列。',eyebrow:'二元函数 / 学习笔记'},
  {id:'plot1',type:'image',col:0,row:14,w:15,h:25,source:'/assets/surface-tight.png',title:'函数曲面'},
  {id:'text1',type:'markdown',col:15,row:14,w:9,h:25,source:'## 先建立直觉\n\n把二元函数看作一张曲面：给定平面上的一个点 $(x, y)$，函数 $z$ 给出该点的高度。以\n\n$$z = \\sin(x) \\cdot \\cos(y)$$\n\n为例，它在平面区域\n\n$$x, y \\in [-3, 3]$$\n\n上形成一个起伏的曲面，既有高点，也有低点。'},
  {id:'code1',type:'code',col:0,row:40,w:24,h:12,source:'import numpy as np\nx = np.linspace(-3, 3, 200)\ny = np.linspace(-3, 3, 200)\nX, Y = np.meshgrid(x, y)\nZ = np.sin(X) * np.cos(Y)'},
  {id:'notes1',type:'markdown',col:0,row:53,w:24,h:10,source:'## 观察与记录\n\n- 曲面在 $x$ 方向和 $y$ 方向上均呈周期性起伏，整体范围为 $-1 \\le z \\le 1$。\n- 当 $x = 0$ 时，$z$ 取 0，曲面穿过平面 $z = 0$；当 $y = 0$ 时，截面为 $z = \\sin(x)$。'}
 ]},
 {id:'page2',title:'梯度与方向',blocks:[
  {id:'title2',type:'title',col:0,row:0,w:24,h:13,source:'梯度与方向',subtitle:'从曲面的形状，找到变化最快的方向。',eyebrow:'二元函数 / 学习笔记'},
  {id:'grad1',type:'markdown',col:0,row:14,w:12,h:22,source:'## 沿着 x 方向\n\n固定 $y$，让 $x$ 发生一点变化。\n\n$$\\frac{\\partial z}{\\partial x} = \\cos(x)\\cos(y)$$\n\n偏导数描述了曲面沿一个方向的局部变化率。'},
  {id:'grad2',type:'markdown',col:12,row:14,w:12,h:22,source:'## 沿着 y 方向\n\n固定 $x$，观察另一方向的变化。\n\n$$\\frac{\\partial z}{\\partial y} = -\\sin(x)\\sin(y)$$\n\n两条方向的信息，一起构成梯度。'},
  {id:'grad3',type:'markdown',col:0,row:37,w:24,h:17,source:'## 把变化率放在一起\n\n$$\\nabla z = \\begin{bmatrix}\\cos(x)\\cos(y) \\\\ -\\sin(x)\\sin(y)\\end{bmatrix}$$\n\n梯度指向函数值增长最快的方向。它的长度，表示这个方向上的变化速度。'}
 ]},
 {id:'page3',title:'练习',blocks:[
  {id:'title3',type:'title',col:0,row:0,w:24,h:13,source:'把直觉变成理解',subtitle:'留一点空白，给自己的思考。',eyebrow:'二元函数 / 练习'},
  {id:'exercise1',type:'markdown',col:0,row:14,w:24,h:20,source:'## 练习\n\n1. 当 $y = 0$ 时，截面是什么形状？\n2. 在 $(0, 0)$ 处，梯度指向哪里？\n3. 找到一个极大值点，解释你是怎么判断的。\n\n双击这块文字，写下你的推导。'},
  {id:'exercise2',type:'markdown',col:0,row:35,w:12,h:18,source:'## 我的推导\n\n从一个简单的截面开始。\n\n$$z(x,0) = \\sin(x)$$'},
  {id:'exercise3',type:'markdown',col:12,row:35,w:12,h:18,source:'## 还想知道\n\n- 如果换一个函数呢？\n- 什么位置的变化最慢？\n- 还有哪些直观的解释？'}
 ]}
]}];
export function newBlock(type,col=0,row=0) {
 return {id:uid(),type,col,row,w:24,h:type==='code'?12:14,source:''};
}
