// Flags from lipis/flag-icons (MIT), 4x3 SVGs bundled in src/assets/flags.
import ae from "../assets/flags/ae.svg";
import au from "../assets/flags/au.svg";
import br from "../assets/flags/br.svg";
import cl from "../assets/flags/cl.svg";
import eu from "../assets/flags/eu.svg";
import jp from "../assets/flags/jp.svg";
import kr from "../assets/flags/kr.svg";
import mx from "../assets/flags/mx.svg";
import ph from "../assets/flags/ph.svg";
import ru from "../assets/flags/ru.svg";
import sg from "../assets/flags/sg.svg";
import th from "../assets/flags/th.svg";
import tr from "../assets/flags/tr.svg";
import tw from "../assets/flags/tw.svg";
import us from "../assets/flags/us.svg";
import vn from "../assets/flags/vn.svg";

/** One country stands for each server region; the shared ones use where Riot hosts or most players are. */
const FLAGS: Record<string, string> = {
  KR: kr, EUW: eu, EUNE: eu, NA: us, BR: br, LAN: mx, LAS: cl, OCE: au, TR: tr, RU: ru, JP: jp,
  PH: ph, SG: sg, TH: th, TW: tw, VN: vn, ME: ae,
};

/** The flag for a League server region, or nothing for unknown regions. Decorative: the region name sits next to it. */
export function RegionFlag({ region }: { region: string }) {
  const src = FLAGS[region];
  return src ? <img className="fa-region-flag" src={src} alt="" width={20} height={15} draggable={false} /> : null;
}
