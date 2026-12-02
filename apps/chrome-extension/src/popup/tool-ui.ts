/**
 * The popup's half of each tool: the mark it is drawn with, and the view it
 * draws for itself.
 *
 * Neither belongs in the registry. Content scripts reach
 * src/common/registry.ts through storage.ts, so anything hanging off a tool's
 * definition ships to every page that tool runs on — a panel renderer would
 * drag the popup's DOM code along, and an icon drags a couple of kilobytes of
 * SVG that no content script will ever draw. The registry says which tools
 * exist; this says what they look like.
 */

import {
	BubbleChatEditIcon,
	Calendar03Icon,
	DarkModeIcon,
	MaximizeScreenIcon,
	TaskEdit01Icon,
	Ticket01Icon,
} from "@hugeicons/core-free-icons";

import type { IconData } from "../common/icons";
import { FACEBOOK_CHATS_ID } from "../tools/facebook-chats/constants";
import { LOTTERY_ID } from "../tools/lottery/constants";
import { renderLotteryPanel } from "../tools/lottery/panel";
import { PINTEREST_THEME_ID } from "../tools/pinterest-theme/constants";
import { T1_TRACKER_ID } from "../tools/t1-tracker/constants";
import { renderT1Panel } from "../tools/t1-tracker/panel";
import { TASK_NAMER_ID } from "../tools/task-namer/constants";
import { X_REPLY_ID } from "../tools/x-reply/constants";
import { YOUTUBE_CINEMA_ID } from "../tools/youtube-cinema/constants";

/** Every tool's mark, from Hugeicons' free Stroke Rounded set. */
const TOOL_ICONS: Record<string, IconData> = {
	[PINTEREST_THEME_ID]: DarkModeIcon,
	[T1_TRACKER_ID]: Calendar03Icon,
	[TASK_NAMER_ID]: TaskEdit01Icon,
	[LOTTERY_ID]: Ticket01Icon,
	[YOUTUBE_CINEMA_ID]: MaximizeScreenIcon,
	[X_REPLY_ID]: BubbleChatEditIcon,
	[FACEBOOK_CHATS_ID]: BubbleChatEditIcon,
};

export function getToolIcon(toolId: string): IconData | undefined {
	return TOOL_ICONS[toolId];
}

/**
 * Draw a tool's panel into `host`, replacing whatever was there.
 *
 * Called again whenever the tool is switched on or off while its detail view is
 * open, so a renderer must be safe to run repeatedly against the same host.
 */
export type PanelRenderer = (host: HTMLElement, enabled: boolean) => void;

const PANELS: Record<string, PanelRenderer> = {
	[T1_TRACKER_ID]: renderT1Panel,
	[LOTTERY_ID]: renderLotteryPanel,
};

export function getPanel(toolId: string): PanelRenderer | undefined {
	return PANELS[toolId];
}
