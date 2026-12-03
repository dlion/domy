const black = [0, 0, 0], white = [255, 255, 255];
const lightSurfaces = ['#faf9f6','#fffefa','#f0f0e9','#eaece5'];
const darkSurfaces = ['#191d1b','#222724','#161a18','#2b322d'];
const rgb = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
const css = channels => '#' + channels.map(n => n.toString(16).padStart(2,'0')).join('');

function luminance(channels) {
  const values = channels.map(n => {
    const s = n / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
  return .2126 * values[0] + .7152 * values[1] + .0722 * values[2];
}

export function contrast(a,b) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first,second)+.05)/(Math.min(first,second)+.05);
}

function blend(from,to,amount) {
  return from.map((n,i) => Math.round(n+(to[i]-n)*amount));
}

function visibleAccent(color,surfaces,ink) {
  const backgrounds = surfaces.map(rgb).flatMap(surface => [surface,blend(surface,color,.23)]);
  for (let step=0; step<=20; step++) {
    const candidate = blend(color,ink,step/20);
    if (backgrounds.every(bg => contrast(candidate,bg)>=4.5)) return css(candidate);
  }
  return css(ink);
}

const palettes = new Map();
export function accentPalette(hex) {
  if (!palettes.has(hex)) {
    const color = rgb(hex);
    palettes.set(hex,{
      onFill: contrast(color,black)>=contrast(color,white)?'#000000':'#ffffff',
      light: visibleAccent(color,lightSurfaces,black),
      dark: visibleAccent(color,darkSurfaces,white)
    });
  }
  return palettes.get(hex);
}
