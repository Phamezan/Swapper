import { adaptSnapIcon } from "@/components/icons/adapt";
import { CheckIcon as SnapCheckIcon } from "@/components/icons/check-icon";
import { EditIcon } from "@/components/icons/edit-icon";
import { RotateCcwIcon } from "@/components/icons/rotate-ccw-icon";
import { SwordsIcon as SnapSwordsIcon } from "@/components/icons/swords-icon";
import { TrophyIcon as SnapTrophyIcon } from "@/components/icons/trophy-icon";
import { UsersIcon } from "@/components/icons/users-icon";

const SwordsSnap = adaptSnapIcon(SnapSwordsIcon, "SwordsIcon", { baseClassName: "rune-preset-swords", strokeWidth: 2, ariaHiddenByDefault: true });
const CrowdSnap = adaptSnapIcon(UsersIcon, "CrowdIcon", { baseClassName: "preset-tab-icon", strokeWidth: 2, ariaHiddenByDefault: true });
const TrophySnap = adaptSnapIcon(SnapTrophyIcon, "TrophyIcon", { baseClassName: "preset-tab-icon", strokeWidth: 2, ariaHiddenByDefault: true });
const PencilSnap = adaptSnapIcon(EditIcon, "PencilIcon", { strokeWidth: 2.2, ariaHiddenByDefault: true });
const CheckSnap = adaptSnapIcon(SnapCheckIcon, "CheckIcon", { strokeWidth: 2.6, ariaHiddenByDefault: true });
const ResetSnap = adaptSnapIcon(RotateCcwIcon, "ResetIcon", { strokeWidth: 2.2, ariaHiddenByDefault: true });

export function SwordsIcon() {
  return <SwordsSnap size={15} />;
}

export function CrowdIcon() {
  return <CrowdSnap size={16} />;
}

export function TrophyIcon() {
  return <TrophySnap size={16} />;
}

export function PencilIcon() {
  return <PencilSnap size={14} />;
}

export function CheckIcon({ size = 15 }: { size?: number }) {
  return <CheckSnap size={size} />;
}

export function ResetIcon({ size = 14 }: { size?: number }) {
  return <ResetSnap size={size} />;
}

export function Spinner() {
  return <span className="runes-spinner" aria-hidden />;
}
