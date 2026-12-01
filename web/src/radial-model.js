export const clampPage = (value, count) => Math.max(0, Math.min(Math.max(0, count - 1), value));
export function dragPage(start, deltaX, count, step = 132) {
  const raw = start - deltaX / step;
  const limited = clampPage(raw, count);
  return limited + Math.tanh((raw - limited) * 2) * .18;
}
export const snapPage = (value, count) => Math.round(clampPage(value, count));
export function arcPose(index, position) {
  const distance = index - position, angle = distance * 26 * Math.PI / 180;
  return {x: Math.sin(angle) * 290, y: (1 - Math.cos(angle)) * 290,
    rotate: distance * 26, scale: Math.max(.78, 1 - Math.abs(distance) * .07),
    opacity: Math.max(0, 1 - Math.abs(distance) * .24)};
}

export function numberArcPose(index, position) {
 const distance = index-position, angle=distance*28*Math.PI/180;
 return {x:Math.sin(angle)*84,y:(1-Math.cos(angle))*84,rotate:distance*28,
  scale:Math.max(.68,1-Math.abs(distance)*.18),opacity:Math.max(0,1-Math.abs(distance)*.29)};
}
