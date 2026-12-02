import type { ToolDefinition } from "../../common/types";
import { FACEBOOK_CHATS_ID } from "./constants";

export const facebookChats: ToolDefinition = {
	id: FACEBOOK_CHATS_ID,
	name: "Facebook Chats",
	description: "Collapse Chats into an avatar sidebar, leaving more room for messages.",
	scope: "facebook.com/messages",
	defaultEnabled: false,
	settings: [],
};
