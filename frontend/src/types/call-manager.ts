import type { AssistantLanguageOption } from "@/lib/languages";
import type { InboundRoute, NotificationItem, UserPreference } from "@/types/assistant";

export type CallRuleSectionId = "busy" | "everyday" | "business";

export type CallerCategoryOption =
  | "all"
  | "unknown"
  | "saved_contacts"
  | "vip"
  | "delivery"
  | "sales_spam"
  | "loan_recovery"
  | "business_clients";

export type RuleActionType =
  | "take_message"
  | "screen_and_hangup"
  | "forward_owner"
  | "send_whatsapp_note"
  | "capture_enquiry"
  | "capture_order"
  | "custom_announcement";

export type DayCode = "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun";

export type AvailabilityMode = "available" | "busy" | "driving" | "dnd" | "custom";

export type ForwardingCondition =
  | "when_busy"
  | "when_unanswered"
  | "when_unreachable"
  | "all_calls";

export interface CallRuleConfig {
  slug: string;
  memoryKey: string;
  section: CallRuleSectionId;
  ruleName: string;
  whenActivates: string;
  whatAiDoes: string;
  triggerCondition: string;
  callerCategory: CallerCategoryOption;
  activeHoursStart: string;
  activeHoursEnd: string;
  days: DayCode[];
  aiGreeting: string;
  aiInstructions: string;
  actions: RuleActionType[];
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifyUrgent: boolean;
  priority: number;
  businessName?: string;
}

export interface CallRuleRecord {
  preset: CallRuleConfig;
  memoryId?: string;
  enabled: boolean;
  config: CallRuleConfig;
  updatedAt?: string;
  isPersisted: boolean;
}

export interface AvailabilitySettings {
  mode: AvailabilityMode;
  autoAnswerEnabled: boolean;
  workingHoursStart: string;
  workingHoursEnd: string;
  nightHoursStart: string;
  nightHoursEnd: string;
  timezone: string;
  customStartDate: string;
  customEndDate: string;
  trustedContactIds: number[];
  emergencyEscalationEnabled: boolean;
  emergencyKeywords: string;
}

export interface SimPhoneConfig {
  mobileNumber: string;
  carrierName: string;
  forwardingCondition: ForwardingCondition;
  forwardingConfigured: boolean;
  destinationNumber: string;
  lastTestedAt?: string | null;
  testStatus?: "untested" | "verified" | "pending_forwarding" | "error";
  testDetail?: string | null;
}

export interface PhoneNumberBundle {
  sim: SimPhoneConfig;
  dedicatedRoute: InboundRoute | null;
  allRoutes: InboundRoute[];
  telephonyProvider: string;
  telephonyFromNumber: string | null;
  simMemoryId?: string;
}

export interface CallManagerSettingsBundle {
  preferences: UserPreference | null;
  availability: AvailabilitySettings;
  availabilityMemoryId?: string;
  phones: PhoneNumberBundle;
  rules: CallRuleRecord[];
  contacts: any[];
  callHistory: any[];
  voicemails: any[];
  notifications: NotificationItem[];
  unreadNotifications: number;
  languageSetting: AssistantLanguageOption;
  backendReachable: boolean;
  usingDemoData: boolean;
}

export interface SimulationMessage {
  id: string;
  sender: "caller" | "ai" | "system";
  text: string;
  timestampLabel: string;
}
