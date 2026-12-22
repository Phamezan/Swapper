// Painted "Daylight" backdrop behind the TFT dashboard.
import sky from "../../assets/daylight/01-sky.webp";
import distance from "../../assets/daylight/02-distance.webp";
import islands from "../../assets/daylight/03-islands.webp";
import summit from "../../assets/daylight/04-summit.webp";
import foliage from "../../assets/daylight/06-foliage.webp";
import "./tft-daylight.css";

const WATER: [number, number, number, number, number, number][] = [
  [449, 296, 12, 108, 0, 1.56], [1465, 302, 11, 113, 0, 1.62], [1598, 210, 7, 189, 0, 1.77],
  [1633, 197, 23, 201, 0, 1.93], [1856, 219, 6, 87, 0, 1.5], [1076, 537, 67, 182, -13, 1.86],
];

let seed = 5291;
const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
const PETALS = Array.from({ length: 24 }, () => {
  const x = 3 + random() * 34;
  const y = 1 + random() * Math.max(3, 19 - x * .43);
  const time = 10 + random() * 10;
  return { left: `${x}%`, top: `${y}%`, width: `${.42 + random() * .6}%`, "--alpha": .34 + random() * .49,
    "--dx": `${11 + random() * 24}cqw`, "--delay": `-${random() * time}s`, "--time": `${time}s`, "--tilt": `${random() * 180}deg` };
});

function Water({ peak }: { peak: boolean }) {
  return <>{WATER.filter(([, y]) => (y > 500) === peak).map(([x, y, w, h, angle, time]) =>
    <div key={x} className="dl-water" style={{ left: `${x / 21}%`, top: `${y / 9}%`, width: `${w / 21}%`, height: `${h / 9}%`,
      ["--angle" as string]: `${angle}deg`, ["--time" as string]: `${time}s` }}><i /><i /></div>)}</>;
}

export function TftDaylight() {
  return <div className="tft-daylight">
    <div className="dl-scene" aria-hidden>
      <img src={sky} alt="" />
      <div className="dl-light" />
      <div className="dl-depth"><div className="dl-drift"><img className="dl-bleed" src={distance} alt="" /></div></div>
      <div className="dl-depth"><img src={islands} alt="" /><Water peak={false} /></div>
      <div className="dl-depth"><img src={summit} alt="" /><Water peak /></div>
      <div className="dl-depth"><img className="dl-bleed" src={foliage} alt="" /></div>
      <div className="dl-depth dl-fx">{PETALS.map((style, i) => <i key={i} className="dl-petal" style={style as React.CSSProperties} />)}</div>
    </div>
  </div>;
}
