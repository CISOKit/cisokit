export function lineDiff(before:string, after:string) {
  const a = before.split("\n"), b = after.split("\n");
  if (Math.max(a.length,b.length)>2000) return null;
  const lengths = Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for (let i=a.length-1;i>=0;i--) for (let j=b.length-1;j>=0;j--)
    lengths[i][j] = a[i]===b[j] ? 1+lengths[i+1][j+1] : Math.max(lengths[i+1][j],lengths[i][j+1]);
  const changes = [];
  let i=0,j=0;
  while (i<a.length || j<b.length) {
    if (a[i]===b[j]) { changes.push({op:"same",text:a[i++]}); j++; }
    else if (j===b.length || (i<a.length && lengths[i+1][j]>=lengths[i][j+1]))
      changes.push({op:"removed",text:a[i++]});
    else changes.push({op:"added",text:b[j++]});
  }
  return changes;
}
