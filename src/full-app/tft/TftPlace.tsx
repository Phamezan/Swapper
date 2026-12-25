import { placeTone } from "./dashboardModel";

const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];

export const ordinal = (place: number) => ORDINALS[place - 1] ?? `${place}th`;

export function Place({ place }: { place: number }) {
  const label = ordinal(place);
  return <span className="tft-place" data-tone={placeTone(place)} aria-label={`${label} place`}>
    <svg viewBox="0 0 40 44" aria-hidden>
      <path className="tft-place-rim" d="M20 0 39 10v23L20 44 1 33V10Z" />
      <path className="tft-place-face" d="M20 3 36 12v18L20 39 4 30V12Z" />
      <path fill="white" opacity=".3" d="M1 10 20 0l19 10-3 2-16-9-16 9Z" />
      <path fill="black" opacity=".16" d="M4 30 20 39l16-9 3 3-19 11L1 33Z" />
    </svg>
    <b>{place}</b>
  </span>;
}
