import { memo } from "react";
import { ArtDefs, pigments } from "./StageArt.jsx";

// The horizon and all platforms share one coordinate space. Keep the sky
// fixed when panning, so a close-up still fills the entire viewport.
export const centers = [117, 323, 529, 735, 941];
export const portraitX = 185;
export const portraitRows = [155, 399, 643, 887, 1131];

function Sky() {
  // Stable coordinates keep the stars still as the replay cursor changes.
  const stars = Array.from({ length: 185 }, (_, i) => {
    const x = (Math.sin(i * 73.81) * 4271) % 529 + 529;
    const y = (Math.sin(i * 37.59) * 1543) % 178 + 180;
    return <circle key={i} cx={x.toFixed(1)} cy={y.toFixed(1)} r={.45 + (i % 7) / 8}
      opacity={.12 + (i % 9) / 18} />;
  });
  return (
    <g fill="#a2dfff">
      {stars}
      <g stroke="url(#sky-line)" fill="none">
        <path d="M-80 105Q81 186 481 196T1140 101" opacity=".32" />
        <path d="M-80 120Q81 187 481 196T1140 123" opacity=".6" />
        <path d="M-80 125Q81 188 481 196T1140 127" strokeWidth="10" opacity=".4" filter="url(#sky-blur)" />
      </g>
    </g>
  );
}

export const Atmosphere = memo(function Atmosphere() {
  const grid = Array.from({ length: 49 }, (_, i) => i - 24);
  const rows = Array.from({ length: 23 }, (_, i) => 182 + 4 * i + .6 * i * i);
  const project = (column, y) => 529 + column * (y - 80) / 7;
  return (
    <svg className="path-sky" viewBox="0 0 1058 530" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="sky-line">
          <stop stopColor="#389dff" />
          <stop offset=".48" stopColor="#636aff" stopOpacity=".1" />
          <stop offset="1" stopColor="#24ceff" />
        </linearGradient>
        <linearGradient id="floor-fade" x2="0" y2="1">
          <stop stopColor="#548fff" stopOpacity="0" />
          <stop offset=".26" stopColor="#5684f3" stopOpacity=".26" />
          <stop offset="1" stopColor="#458bff" stopOpacity="0" />
        </linearGradient>
        <filter id="sky-blur" x="-20%" y="-80%" width="140%" height="260%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>
      <Sky />
      <path d={grid.map(i => `M${project(i, 176)} 176L${project(i, 530)} 530`).join("")}
        stroke="url(#floor-fade)" strokeWidth=".85" />
      {rows.map((y, i) => (
        <g key={y} opacity={.32 * Math.sin(i / rows.length * Math.PI)}>
          <path d={`M0 ${y}h1058`} stroke="#4e88db" opacity=".39" strokeWidth=".8" />
          <path d={grid.map(c => `M${project(c, y).toFixed(1)} ${y}h.1`).join("")}
            stroke="#7ec2ff" strokeWidth={i % 3 === 0 ? 2.3 : 1.4} strokeLinecap="round" />
        </g>
      ))}
    </svg>
  );
});

const lid = "M-76-6L-13-37Q0-43 13-37L76-6Q88 0 76 7L13 39Q0 45-13 39L-76 7Q-88 0-76-6Z";
const rim = "M-82 0Q-82 4-76 7L-13 39Q0 45 13 39L76 7Q82 4 82 0";
const wall = rim + "V13Q82 17 76 20L13 52Q0 58-13 52L-76 20Q-82 17-82 13Z";

export const SceneDefs = memo(function SceneDefs() {
  return (
    <defs>
      <ArtDefs />
      {[4, 10].map(radius => (
        <filter key={radius} id={"bloom" + radius} x="-80%" y="-100%" width="260%" height="300%" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation={radius} />
        </filter>
      ))}
      <radialGradient id="radiance">
        <stop stopColor="white" />
        <stop offset=".38" stopColor="white" stopOpacity=".46" />
        <stop offset="1" stopColor="white" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="polished">
        {[
          [0, "#6585aa"], [.025, "#263c5c"], [.08, "#0a1936"], [.37, "#1b3965"],
          [.47, "#305184"], [.5, "#4668a1"], [.54, "#0e213c"], [.78, "#020b20"],
          [.945, "#0c1a3c"], [.98, "#293e6c"], [1, "#628ce0"],
        ].map(([offset, color]) => <stop key={offset} offset={offset} stopColor={color} />)}
      </linearGradient>
      <linearGradient id="tint" x2="0" y2="1">
        <stop stopColor="#eefbff" stopOpacity=".33" />
        <stop offset=".5" stopColor="#3763ae" stopOpacity=".1" />
        <stop offset="1" stopColor="#000522" stopOpacity=".63" />
      </linearGradient>
      <linearGradient id="success" x2=".26" y2="1">
        <stop stopColor="#59ffdf" />
        <stop offset=".5" stopColor="#14ebbc" />
        <stop offset="1" stopColor="#09bf96" />
      </linearGradient>
      <linearGradient id="beam" x2="0" y2="1">
        <stop stopColor="#fff" stopOpacity="0" />
        <stop offset="1" stopColor="#fff" stopOpacity=".56" />
      </linearGradient>
      <linearGradient id="return-fill" x2="0" y2="1">
        <stop stopColor="#4a311e" />
        <stop offset="1" stopColor="#191a2d" />
      </linearGradient>
      {pigments.map(([light, mid, dark], i) => (
        <radialGradient key={i} id={"emission-" + i}>
          <stop stopColor={light} />
          <stop offset=".4" stopColor={mid} stopOpacity=".66" />
          <stop offset="1" stopColor={dark} stopOpacity="0" />
        </radialGradient>
      ))}
      <path id="glint" d="M-12 0Q-1.4-1.4 0-12Q1.4-1.4 12 0Q1.4 1.4 0 12Q-1.4 1.4-12 0Z" fill="#fff" />
      <g id="plinth" strokeLinejoin="round">
        <path d={wall} fill="url(#polished)" stroke="#090f24" strokeWidth="1.4" />
        <path d={wall} fill="currentColor" opacity=".16" />
        <path d={lid} fill="#0b1d40" stroke="currentColor" strokeWidth="1.7" />
        <path d={lid} fill="currentColor" opacity=".24" />
        <path d={lid} fill="url(#tint)" />
        <path d={rim} transform="translate(0 11)" stroke="currentColor" strokeOpacity=".72" fill="none" />
        <path d="M-80 5V15M80 4V15 M-69 12V22 M69 12V22" stroke="white" opacity=".54" />
      </g>
    </defs>
  );
});

export function Plinth({ index }) {
  const light = `url(#emission-${index})`;
  return (
    <g color={pigments[index][0]} transform="scale(.91 .95)">
      <ellipse cy="-22" rx="135" ry="142" fill={light} opacity=".34" />
      <ellipse cy="40" rx="120" ry="58" fill={light} opacity=".8" />
      <ellipse cy="44" rx="78" ry="25" fill="#020821" opacity=".9" filter="url(#bloom10)" />
      <path d={lid} transform="translate(0 34) scale(1.08)" stroke="currentColor" fill="none" opacity=".52" />
      <path d={rim} transform="translate(0 29)" stroke="currentColor" fill="none" strokeWidth="5" filter="url(#bloom4)" />
      <use href="#plinth" y="21" />
      <use href="#plinth" y="10" transform="scale(.93 1)" />
      <path d={rim} transform="translate(0 16) scale(.97 1)" fill="none" stroke="currentColor" strokeWidth="6" filter="url(#bloom4)" />
      <path d={rim} transform="translate(0 16) scale(.97 1)" fill="none" stroke="currentColor" strokeWidth="3.8" />
      <path d={rim} transform="translate(0 16) scale(.97 1)" fill="none" stroke="white" strokeWidth="1.5" />
      <use href="#plinth" />
      <path d={rim} transform="translate(0 16) scale(.97 1)" fill="none" stroke="currentColor" strokeWidth="7" opacity=".55" filter="url(#bloom4)" />
      <path d={lid} transform="scale(.89 .82)" stroke="currentColor" strokeOpacity=".8" fill="#011634" fillOpacity=".51" />
      <path d={rim} stroke="white" strokeOpacity=".94" strokeWidth="1.7" fill="none" />
      <ellipse rx="68" ry="27" fill={light} />
      <ellipse rx="46" ry="17" stroke="currentColor" strokeWidth="1.5" fill="none" />
      <g transform="scale(1 .38)" fill="none" stroke="currentColor">
        <circle className="orbit" r="54" strokeWidth="3" strokeDasharray="39 6 6 6 21 92" opacity=".95" />
        <circle r="37" strokeWidth="3" strokeDasharray="1 5" />
      </g>
      <ellipse rx="36" ry="8" fill="url(#radiance)" />
      <g className="projection">
        <path d="M-60-113H60L39 1Q0 19-39 1Z" fill="currentColor" opacity=".085" filter="url(#bloom10)" />
        <path d="M-54-92H54L41 0Q0 13-41 0Z" fill="url(#beam)" opacity=".42" />
        {[-36, -26, -18, 21, 34, 41].map((x, i) => (
          <path key={x} d={`M${1.35 * x} ${-72 - i * 5}L${x} 0l3 2Z`} fill="url(#beam)" opacity=".64" />
        ))}
      </g>
      <use href="#glint" transform="translate(-60 15) scale(.74)" />
      <use href="#glint" transform="translate(68 11) scale(.46)" />
    </g>
  );
}

export function Links({ states, portrait }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {centers.slice(1).map((end, i) => {
        const enabled = states[i] === "done" && states[i + 1] !== "pending";
        const position = portrait
          ? `translate(${portraitX} ${portraitRows[i] + 99}) rotate(90) scale(.46 .86)`
          : `translate(${(centers[i] + end) / 2} 10)`;
        return (
          <g key={end} transform={position} className={enabled ? "link-lit" : "link-idle"}>
            <path d="M-70 0H70" stroke="#081632" strokeWidth="21" />
            <path d="M-70-8H70M-70 8H70" stroke="currentColor" strokeWidth="1.3" opacity=".62" />
            {enabled && <>
              <rect x="-64" y="-9" width="128" height="18" fill="#008cff" filter="url(#bloom10)" />
              <path d="M-68 0H68" stroke="#62eaff" strokeWidth="4" filter="url(#bloom4)" />
              <path className="link-ray" d="M-68 -8H68M-68 8H68" stroke="white" strokeWidth="2.5" strokeDasharray="18 118" />
            </>}
            <path d="M-72 0H-19 M19 0H72" stroke="currentColor" strokeWidth="2" />
            {[-1, 0, 1].map(n => (
              <path key={n} className="flow-arrow" style={{ animationDelay: (n - i * 3) * .18 + "s" }}
                d={`M${n * 10 - 3} -6l6 6-6 6`} stroke="currentColor" strokeWidth="3.4" />
            ))}
          </g>
        );
      })}
    </g>
  );
}
