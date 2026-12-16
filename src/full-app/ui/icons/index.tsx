import type { ComponentType, ForwardRefExoticComponent, RefAttributes } from "react";
import { adaptSnapIcon, type SnapAdapterProps } from "@/components/icons/adapt";
import type { AnimatedIconHandle, AnimatedIconProps } from "@/components/icons/types";
import { ActivityIcon } from "@/components/icons/activity-icon";
import { AlertTriangleIcon } from "@/components/icons/alert-triangle-icon";
import { ArrowUpRightLaunchIcon } from "@/components/icons/arrow-up-right-launch";
import { ArrowsSwapHorizontalIcon } from "@/components/icons/arrows-swap-horizontal";
import { ArrowsSwapVerticalIcon } from "@/components/icons/arrows-swap-vertical";
import { BarChartIcon } from "@/components/icons/bar-chart-icon";
import { CheckIcon as SnapCheckIcon } from "@/components/icons/check-icon";
import { ChevronLeftIcon } from "@/components/icons/chevron-left-icon";
import { ChevronRightIcon } from "@/components/icons/chevron-right-icon";
import { CircleCheckIcon } from "@/components/icons/circle-check-icon";
import { CircleXIcon } from "@/components/icons/circle-x-icon";
import { FileTextIcon } from "@/components/icons/file-text-icon";
import { GaugeIcon } from "@/components/icons/gauge-icon";
import { GridIcon } from "@/components/icons/grid-icon";
import { GripIcon as SnapGripIcon } from "@/components/icons/grip-icon";
import { InfoIcon as SnapInfoIcon } from "@/components/icons/info-icon";
import { LayersIcon } from "@/components/icons/layers-icon";
import { PlayIcon as SnapPlayIcon } from "@/components/icons/play-icon";
import { PlusIcon } from "@/components/icons/plus-icon";
import { RefreshCwIcon } from "@/components/icons/refresh-icon";
import { SearchIcon as SnapSearchIcon } from "@/components/icons/search-icon";
import { SettingsIcon as SnapSettingsIcon } from "@/components/icons/settings-icon";
import { ShieldCheckIcon } from "@/components/icons/shield-check-icon";
import { StoreIcon } from "@/components/icons/store-icon";
import { SwordsIcon } from "@/components/icons/swords-icon";
import { UserPlusIcon } from "@/components/icons/user-plus-icon";
import { UsersIcon } from "@/components/icons/users-icon";
import { WrenchIcon as SnapWrenchIcon } from "@/components/icons/wrench-icon";
import { Icon, type IconProps } from "./Icon";

export type { IconProps };

/** Riot designer commentary. */
export const MessageIcon = (props: IconProps) => <Icon {...props}><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z" /><path d="M7.5 9h9m-9 4h5" /></Icon>;

const fromSnap = (
  IconComponent: ForwardRefExoticComponent<AnimatedIconProps & RefAttributes<AnimatedIconHandle>>,
  name: string,
): ComponentType<IconProps> => {
  const Adapted = adaptSnapIcon(IconComponent, name, {
    baseClassName: "sw-icon",
    strokeWidth: 1.75,
    ariaHiddenByDefault: true,
  });
  const Wrapped = (p: IconProps) => <Adapted {...(p as SnapAdapterProps)} />;
  Wrapped.displayName = name;
  return Wrapped;
};

/* Navigation */

export const DashboardIcon = fromSnap(GaugeIcon, "DashboardIcon");

export const TierlistIcon = fromSnap(BarChartIcon, "TierlistIcon");

export const MatchupsIcon = fromSnap(SwordsIcon, "MatchupsIcon");

export const CompsIcon = fromSnap(GridIcon, "CompsIcon");

export const DraftIcon = fromSnap(LayersIcon, "DraftIcon");

export const LiveGameIcon = fromSnap(ActivityIcon, "LiveGameIcon");

export const PatchNotesIcon = fromSnap(FileTextIcon, "PatchNotesIcon");

export const AccountsIcon = fromSnap(UsersIcon, "AccountsIcon");

export const ModsIcon = fromSnap(StoreIcon, "ModsIcon");

export const SettingsIcon = fromSnap(SnapSettingsIcon, "SettingsIcon");

/* Actions */

export const SwitchIcon = fromSnap(ArrowsSwapHorizontalIcon, "SwitchIcon");

export const AddAccountIcon = fromSnap(UserPlusIcon, "AddAccountIcon");

export const AddIcon = fromSnap(PlusIcon, "AddIcon");

export const GripIcon = fromSnap(SnapGripIcon, "GripIcon");

export const ReorderIcon = fromSnap(ArrowsSwapVerticalIcon, "ReorderIcon");

export const SearchIcon = fromSnap(SnapSearchIcon, "SearchIcon");

export const BackIcon = fromSnap(ChevronLeftIcon, "BackIcon");

export const ForwardIcon = fromSnap(ChevronRightIcon, "ForwardIcon");

export const RefreshIcon = fromSnap(RefreshCwIcon, "RefreshIcon");

export const PlayIcon = fromSnap(SnapPlayIcon, "PlayIcon");

export const CheckIcon = fromSnap(SnapCheckIcon, "CheckIcon");

export const WrenchIcon = fromSnap(SnapWrenchIcon, "WrenchIcon");

/* Status (banners and notices) */

export const InfoIcon = fromSnap(SnapInfoIcon, "InfoIcon");

export const WarningIcon = fromSnap(AlertTriangleIcon, "WarningIcon");

export const ErrorIcon = fromSnap(CircleXIcon, "ErrorIcon");

export const SuccessIcon = fromSnap(CircleCheckIcon, "SuccessIcon");

/* Draft badges */

export const PokeIcon = fromSnap(ArrowUpRightLaunchIcon, "PokeIcon");

export const WeaksideIcon = fromSnap(ShieldCheckIcon, "WeaksideIcon");
