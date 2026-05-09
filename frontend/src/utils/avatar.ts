function hashStringToInt(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function pickInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";

  const first = trimmed[0];
  return first.toUpperCase();
}

function colorFromSeed(seed: number): { bg: string; fg: string } {
  const hue = seed % 360;
  const bg = `hsl(${hue} 70% 45%)`;
  const fg = "#ffffff";
  return { bg, fg };
}

export function buildAvatarSvgDataUrl(params: {
  name: string;
  seed: string;
  size?: number;
}): string {
  const { name, seed, size = 128 } = params;
  const intSeed = hashStringToInt(seed || name || "seed");
  const { bg, fg } = colorFromSeed(intSeed);
  const initial = pickInitial(name);

  const fontSize = Math.round(size * 0.46);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="100%" height="100%" rx="${Math.round(size * 0.5)}" ry="${Math.round(size * 0.5)}" fill="${bg}"/>
  <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" fill="${fg}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,\"Noto Sans\",\"Apple Color Emoji\",\"Segoe UI Emoji\"" font-size="${fontSize}" font-weight="700">${initial}</text>
</svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
