import { User } from "@/components/icons/lucide";
import type { ProBuild } from "../runes/types";
import { usePlayerPhoto } from "./PlayerPhoto";

export function ProAvatar({ match }: { match: Pick<ProBuild, "otp" | "proName"> }) {
  const photo = usePlayerPhoto(match.otp ? null : match.proName);
  if (match.otp) return <span className="cv-pro-avatar is-otp" aria-label="One trick">OTP</span>;
  return <span className="cv-pro-avatar" aria-hidden>{photo ? <img src={photo} alt="" draggable={false} /> : <User size={22} />}</span>;
}
