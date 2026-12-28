// Each illustration is centred on its own 112-unit canvas. The three stops
// are shared with the projected light and the edge of the plinth underneath.
export const pigments = [
  ["#59ffe4", "#00c7c6", "#036a91"],
  ["#78eaff", "#169aff", "#1141d9"],
  ["#d2b5ff", "#9563ff", "#4524c4"],
  ["#8eeaff", "#378bff", "#2233da"],
  ["#77ffec", "#12cde6", "#0367a3"],
];

export function ArtDefs() {
  return (
    <>
      <linearGradient id="porcelain" x1="0" x2="1" y2=".24">
        <stop stopColor="#bce5ff" />
        <stop offset=".31" stopColor="white" />
        <stop offset=".57" stopColor="#f0fbff" />
        <stop offset=".86" stopColor="#88cbff" />
        <stop offset="1" stopColor="#4279c9" />
      </linearGradient>
      <linearGradient id="crystal" x2=".85" y2="1">
        <stop stopColor="#fff" />
        <stop offset=".37" stopColor="#fff" stopOpacity=".13" />
        <stop offset=".46" stopColor="#fff" stopOpacity=".04" />
        <stop offset="1" stopColor="#fff" stopOpacity=".36" />
      </linearGradient>
      <linearGradient id="exhaust" x2="0" y2="1">
        <stop stopColor="white" />
        <stop offset=".25" stopColor="#81ffff" />
        <stop offset="1" stopColor="#00caff" stopOpacity="0" />
      </linearGradient>
      {pigments.map(([light, mid, dark], i) => (
        <linearGradient id={"enamel-" + i} key={light} x2=".42" y2="1">
          <stop stopColor={light} />
          <stop offset=".46" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      ))}
    </>
  );
}

function Restore() {
  const cover = "M-44 34L-37-8Q-36-16-28-16H44Q53-16 51-7L43 34Q42 42 34 42H-37Q-46 42-44 34Z";
  return (
    <g transform="skewY(-8)">
      <path d="M-49 32V-36Q-49-44-41-44H-18Q-13-44-10-40L-4-33H33Q41-33 41-25V34Q41 42 33 42H-39Q-49 42-49 32Z"
        fill="url(#enamel-0)" stroke="#b8ffff" strokeWidth="2.2" />
      <path d="M-45 30V-27H37V33Z" fill="#065077" />
      <rect x="-38" y="-32" width="69" height="53" rx="5" fill="#8deeff" stroke="#e1ffff" strokeWidth="1.8" />
      <rect x="-31" y="-26" width="68" height="46" rx="5" fill="url(#porcelain)" stroke="white" strokeWidth="2" />
      <path d={cover} transform="translate(0 4)" fill="#03597b" stroke="#29ddd5" strokeWidth="2" />
      <path d={cover} fill="url(#enamel-0)" stroke="#aefff5" strokeWidth="2.4" />
      <path d={cover} fill="url(#crystal)" opacity=".7" />
      <path d="M-39 28L-33-7Q-32-12-27-12H42L29-4Z" fill="#eeffff" opacity=".18" />
      <path d="M-47-25V-35Q-47-42-40-42H-21 M-34-14H-13 M-39 40H-23" fill="none" stroke="white" strokeWidth="2" />
      <path d="M-5-2L19 13-5 28Z" fill="none" stroke="#0087a8" strokeWidth="11" filter="url(#bloom4)" />
      <path d="M-5-2L19 13-5 28Z" fill="url(#porcelain)" stroke="white" strokeWidth="3.6" />
    </g>
  );
}

function Plan() {
  return (
    <g transform="skewY(-10)">
      <rect x="-36" y="-41" width="73" height="91" rx="10" fill="#005678" stroke="#48fff1" />
      <rect x="-39" y="-45" width="72" height="91" rx="10" fill="url(#enamel-0)" stroke="#adfff5" strokeWidth="2" />
      <rect x="-33" y="-39" width="60" height="79" rx="6" fill="#033b61" opacity=".55" />
      <rect x="-33" y="-39" width="60" height="79" rx="6" fill="url(#crystal)" stroke="#bcfffa" strokeOpacity=".6" />
      <path d="M-33 11V-32Q-33-39-26-39H20Q27-39 27-32V-19Z" fill="white" opacity=".12" />
      <rect x="-20" y="-46" width="34" height="14" rx="5" fill="#047b9a" />
      <path d="M-15-48H-11A8 8 0 0 1 5-48H9Q14-48 14-43V-39Q14-36 10-36H-16Q-20-36-20-39V-43Q-20-48-15-48Z"
        fill="url(#porcelain)" stroke="white" strokeWidth="1.5" />
      <circle cx="-3" cy="-48" r="3" fill="#008ea9" />
      {[-17, 2, 21].map(y => (
        <g transform={`translate(0 ${y})`} key={y}>
          <path d="M-24 0l4 4 8-9" stroke="#a0fff1" strokeWidth="4" fill="none" />
          <path d="M-4 0H16" stroke="white" strokeWidth="4.2" />
        </g>
      ))}
      <path d="M-36 29V-31 M-31-44H-23 M35-21V9" stroke="white" strokeOpacity=".8" strokeWidth="1.5" />
    </g>
  );
}

function Editor() {
  return (
    <g transform="skewY(9)">
      <rect x="-38" y="-46" width="91" height="77" rx="10" fill="#0864e8" fillOpacity=".48" stroke="#3bafff" />
      <rect x="-44" y="-40" width="92" height="79" rx="10" fill="#0440c9" stroke="#19baff" strokeWidth="1.6" />
      <rect x="-50" y="-36" width="93" height="79" rx="10" fill="url(#enamel-1)" stroke="#b1f8ff" strokeWidth="2.2" />
      <rect x="-46" y="-32" width="85" height="71" rx="7" fill="#092e8e" />
      <rect x="-46" y="-32" width="85" height="71" rx="7" fill="url(#crystal)" opacity=".87" />
      <path d="M-46-15H39" stroke="#8ceaff" strokeWidth="1.6" />
      {[-37, -28, -19].map(x => <circle key={x} cx={x} cy="-24" r="2.45" fill="#c5f8ff" />)}
      <path d="M-45 14V-27Q-45-32-39-32H30Z" fill="white" opacity=".14" />
      <path d="M-19 0L-32 11-19 22 M13 0L26 11 13 22 M2-5L-8 27"
        stroke="#168cff" strokeWidth="9" filter="url(#bloom4)" fill="none" />
      <path d="M-19 0L-32 11-19 22 M13 0L26 11 13 22 M2-5L-8 27"
        stroke="white" strokeWidth="5.2" fill="none" />
      <path d="M-39-35H-8 M-49-12V10 M9 42H32" stroke="white" opacity=".8" />
    </g>
  );
}

const shield = "M0-55Q17-41 46-37V-5Q46 34 0 56Q-46 34-46-5V-37Q-17-41 0-55Z";

function Review() {
  return (
    <g>
      <path d={shield} transform="translate(0 5)" fill="#3820a4" stroke="#b794ff" strokeWidth="1.6" />
      <path d={shield} fill="url(#enamel-2)" stroke="#e1caff" strokeWidth="2.4" />
      <path d={shield} transform="scale(.91)" fill="#39249c" stroke="#6d4dce" strokeWidth="2" />
      <path d={shield} transform="scale(.83)" fill="url(#enamel-2)" stroke="#f2cfff" strokeWidth="2" />
      <path d="M0-45V46Q38 26 38-4V-30Q14-34 0-45Z" fill="#3114a9" fillOpacity=".44" />
      <path d="M-38-30Q-14-34 0-45Q15-34 38-30L0-10-33 13Q-39 4-38-30Z" fill="url(#crystal)" opacity=".64" />
      <path d="M-46-36Q-17-41 0-55L8-50 M45-32V-18 M-41 13Q-34 35-9 49"
        fill="none" stroke="#fff" strokeWidth="2" />
      <path d="M-20-2L-6 12 21-15" fill="none" stroke="#b2a7ff" strokeWidth="13" filter="url(#bloom4)" />
      <path d="M-20-2L-6 12 21-15" fill="none" stroke="#fff" strokeWidth="7.5" />
    </g>
  );
}

const glass = "M-15-39V-13L-42 29Q-52 47-30 47H30Q52 47 42 29L15-13V-39Z";

function Verification() {
  return (
    <g transform="rotate(9)">
      <path d={glass} transform="translate(1 3)" fill="#1443bc" stroke="#4b9cff" strokeWidth="3.5" />
      <path d={glass} fill="url(#enamel-3)" stroke="#c4f8ff" strokeWidth="3" />
      <path d={glass} fill="url(#crystal)" />
      <path d="M-10-38V-12L-36 30Q-42 41-30 41H30Q42 41 36 30L10-12V-38Z" fill="#0b287b" opacity=".68" />
      <path d="M-21 6Q-11 1 2 7T21 5L36 30Q43 41 29 41H-29Q-43 41-36 30Z" fill="url(#enamel-3)" />
      <path d="M-21 6Q-11 1 2 7T21 5" fill="none" stroke="#7fffff" strokeWidth="3" />
      <path d="M-16-17V-37 M-18-7L-39 27 M-26 46H6 M19-5L34 19" stroke="white" strokeWidth="2.4" />
      <rect x="-22" y="-47" width="44" height="12" rx="5" fill="url(#porcelain)" stroke="white" strokeWidth="1.8" />
      <ellipse cy="-45" rx="16" ry="2.8" fill="#2774e8" />
      <g fill="#c0ffff" stroke="white">
        <circle cx="-11" cy="19" r="4.5" />
        <circle cx="7" cy="31" r="2.8" />
        <circle cx="4" cy="-3" r="2.8" />
        <circle cx="1" cy="-56" r="3.5" />
        <circle cx="16" cy="-64" r="2.2" />
      </g>
    </g>
  );
}

function Delivery() {
  return (
    <g transform="translate(3 -3) rotate(36)">
      <path d="M-14 32Q-17 46 0 80Q17 46 14 32Z" fill="url(#exhaust)" filter="url(#bloom4)" />
      <path d="M-9 34Q-12 48 0 69Q12 48 9 34Z" fill="url(#exhaust)" />
      <path d="M-17-3Q-39 9-39 42Q-27 33-11 30 M17-3Q39 9 39 42Q27 33 11 30"
        fill="url(#enamel-4)" stroke="#85ffff" strokeWidth="1.7" />
      <path d="M-36 37L-19 10-16 28 M35 37L19 10 16 28" fill="#046094" />
      <path d="M-17 22L-14 37Q0 42 14 37L17 22" fill="#09528b" stroke="#79f8ff" strokeWidth="2.3" />
      <path d="M0-65Q36-30 18 27Q0 33-18 27Q-36-30 0-65Z" fill="url(#porcelain)" stroke="#dbffff" strokeWidth="2" />
      <path d="M0-65Q13-52 18-36Q0-32-18-36Q-13-52 0-65Z" fill="url(#enamel-4)" stroke="#9effff" strokeWidth="1.7" />
      <path d="M-22 15Q0 21 22 15L18 27Q0 33-18 27Z" fill="url(#enamel-4)" />
      <circle cy="-12" r="14" fill="#235798" stroke="white" strokeWidth="2.6" />
      <circle cy="-12" r="10.5" fill="url(#enamel-4)" stroke="#042b72" strokeWidth="1.6" />
      <path d="M-7-12Q-6-19 0-19 M-11-45L-5-56" stroke="white" strokeWidth="2.6" fill="none" />
      <path d="M0 8Q-9 23 0 45Q9 23 0 8Z" fill="#14bcd5" stroke="#b6ffff" strokeWidth="1.6" />
    </g>
  );
}

function Package() {
  const box = "M0-52L47-29V26L0 52-47 26V-29Z";
  return (
    <g>
      <path d={box} transform="translate(0 4)" fill="#045f84" stroke="#25dccf" strokeWidth="2" />
      <path d={box} fill="url(#enamel-0)" />
      <path d="M-47-29L0-5V52L-47 26Z" fill="url(#enamel-0)" />
      <path d="M47-29L0-5V52L47 26Z" fill="#044972" opacity=".55" />
      <path d="M0-52L47-29L0-5L-47-29Z" fill="url(#crystal)" />
      <path d="M-47-29L0-5L47-29M0-5V52" fill="none" stroke="#adfff5" strokeWidth="2.2" />
      <path d="M-47-29L0-5L47-29L0 17L-47 5Z" fill="url(#crystal)" opacity=".55" />
      <path d="M-24-40L23-17" stroke="#087b8d" strokeWidth="2.5" />
      <path d="M15-45L31-37L-16-13V7L-24-2L-32-1V-21Z" fill="url(#porcelain)" stroke="#ebffff" strokeWidth="1.4" />
      <path d="M-32-21L-16-13V7L-24-2L-32-1Z" fill="#198abb" opacity=".4" />
      <path d="M17 24L36 14M17 31L29 25" stroke="#b4ffff" strokeWidth="3.5" />
      <path d={box} fill="none" stroke="#a5fff5" strokeWidth="2.4" />
      <path d="M-47-16V-29L-11-47 M8-9L46-29 M0 3V26" fill="none" stroke="white" strokeWidth="2.2" />
    </g>
  );
}

function Regression() {
  const arrow = "M-48-6A48 48 0 0 1 37-31L46-40L47-10L17-12L27-21A34 34 0 0 0-34-6Z";
  const pulse = "M-29 1H-15L-7-16L3 18L12-5L17 1H29";
  return (
    <g>
      <circle cy="2" r="42" fill="#0a318d" stroke="#398bff" strokeWidth="2" />
      <circle r="38" fill="url(#crystal)" stroke="#86dfff" strokeWidth="1.8" />
      {[0, 180].map(angle => (
        <g key={angle} transform={`rotate(${angle})`}>
          <path d={arrow} transform="translate(0 4)" fill="#1036bc" stroke="#287bff" strokeWidth="2" />
          <path d={arrow} fill="url(#enamel-3)" stroke="#bbf8ff" strokeWidth="2.3" />
          <path d="M-46-14A47 47 0 0 1 10-46 M37-31L46-40V-24" fill="none" stroke="white" strokeWidth="2.2" />
        </g>
      ))}
      <path d={pulse} fill="none" stroke="#20cfff" strokeWidth="10" filter="url(#bloom4)" />
      <path d={pulse} fill="none" stroke="white" strokeWidth="5" />
    </g>
  );
}

function Commit() {
  const shackle = "M-25-4V-23A25 25 0 0 1 25-23V-4";
  const commit = "M-26 16H-12M12 16H26M12 16A12 12 0 1 1-12 16A12 12 0 1 1 12 16Z";
  return (
    <g transform="skewY(-7)">
      <g fill="none">
        <path d={shackle} transform="translate(4 2)" stroke="#1968c8" strokeWidth="15" />
        <path d={shackle} stroke="#bdffff" strokeWidth="14" />
        <path d={shackle} stroke="url(#porcelain)" strokeWidth="11" />
        <path d="M-29-23Q-28-43-9-50" stroke="white" strokeWidth="3" />
      </g>
      <rect x="-38" y="-13" width="84" height="64" rx="12" fill="#0d45b1" stroke="#4ecaff" strokeWidth="2" />
      <rect x="-43" y="-16" width="83" height="64" rx="12" fill="url(#enamel-1)" stroke="#abf8ff" strokeWidth="2.5" />
      <rect x="-38" y="-11" width="73" height="54" rx="8" fill="#092e90" fillOpacity=".6" stroke="#76eaff" strokeWidth="1.5" />
      <rect x="-38" y="-11" width="73" height="54" rx="8" fill="url(#crystal)" opacity=".85" />
      <path d="M-38 22V-3Q-38-11-30-11H29Z" fill="white" opacity=".14" />
      <path d={commit} fill="none" stroke="#24bcff" strokeWidth="10" filter="url(#bloom4)" />
      <path d={commit} fill="none" stroke="white" strokeWidth="5.5" />
      <path d="M-42 7V-4Q-42-15-31-15H-10 M9 47H27" stroke="white" strokeWidth="2" fill="none" />
    </g>
  );
}

function Repair() {
  const wrench = "M-11-12A26 26 0 0 1-12-59L-12-35L0-28L12-35V-59A26 26 0 0 1 11-12L15 40A15 15 0 0 1-15 40Z";
  return (
    <g>
      <g transform="rotate(-43)">
        <path d="M-5 8V-33L-9-39L-6-59H6L9-39L5-33V8Z" fill="url(#porcelain)" stroke="#bcf8ff" strokeWidth="2" />
        <rect x="-15" y="0" width="30" height="58" rx="12" fill="url(#enamel-1)" stroke="#b2f3ff" strokeWidth="2.4" />
        <rect x="-17" y="0" width="34" height="9" rx="4" fill="url(#porcelain)" stroke="white" />
        <path d="M-6 19V45 M5 19V45" stroke="#0745b0" strokeWidth="4" />
        <path d="M-9 17V41" stroke="#d7ffff" strokeWidth="2" />
      </g>
      <g transform="rotate(43) translate(0 3)">
        <path d={wrench} transform="translate(4 2)" fill="#1248ad" stroke="#40b9ff" strokeWidth="2.4" />
        <path d={wrench} fill="url(#porcelain)" stroke="#edffff" strokeWidth="2.3" />
        <path d="M-11-12L0-6L11-12L14 38H-14Z" fill="url(#enamel-1)" />
        <path d="M-5-4L-7 26H7L5-4L0-1Z" fill="#063288" opacity=".6" />
        <path d="M-11-27L0-20L11-27 M-8 0L-10 24" stroke="white" fill="none" strokeWidth="2.4" />
        <circle cy="40" r="10" fill="#0c6ccc" stroke="#d5ffff" strokeWidth="2" />
        <circle cy="40" r="6" fill="#061e58" stroke="#64e6ff" strokeWidth="2" />
      </g>
    </g>
  );
}

const art = { Restore, Plan, Editor, Verification, Package, Review, Regression, Commit, Delivery, Repair };

export function Illustration({ name }) {
  const Icon = art[name];
  return (
    <g strokeLinejoin="round" strokeLinecap="round" className="stage-art">
      <Icon />
    </g>
  );
}
