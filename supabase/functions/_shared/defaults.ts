// The default SUTRA sequence (editable per campaign in the app).
export interface StepInput {
  step_no: number;
  channel: "email" | "whatsapp" | "instagram" | "social";
  day_offset: number;
  subject_template?: string | null;
  body_template?: string | null;
  wa_template_name?: string | null;
  wa_template_lang?: string;
  wa_template_params?: string[];
  is_followup_in_thread?: boolean;
}

export const DEFAULT_STEPS: StepInput[] = [
  {
    step_no: 1, channel: "email", day_offset: 0, is_followup_in_thread: false,
    subject_template: "{Silver jewellery for {store}|Handmade 925 silver for {store}|Jaipur silver for {store}}",
    body_template: `{Hi|Hello|Namaste} {first_name},

{custom_line}

I'm {sender_first_name} from SUTRA in Johari Bazar, Jaipur. Our karigars hand-make 925 sterling silver jewellery in Kundan, Polki, Jadau and Meenakari: the heritage look, in silver, at prices a boutique can work with.

We supply stores in India and abroad, with low minimums for a first order.

Would it help if I sent our wholesale line sheet for {store}?

{Warm regards|Best regards|Thanks},
{sender_first_name}`,
  },
  {
    step_no: 2, channel: "social", day_offset: 1,
    body_template: "{Hi|Hello} {first_name}! I'm {sender_first_name} from SUTRA, a 925 silver jewellery workshop in Jaipur (Kundan, Polki, Meenakari). I emailed you about wholesale for {store}. Happy to share our line sheet here if that's easier.",
    wa_template_name: null, wa_template_lang: "en", wa_template_params: ["{first_name}", "{store}"],
  },
  {
    step_no: 3, channel: "email", day_offset: 3, is_followup_in_thread: true,
    body_template: `{Hi|Hello} {first_name}, bringing this back to the top of your inbox.

Many of our store partners start with a small mixed trial order of 20 to 30 pieces to see what sells with their customers. Shall I send the line sheet with wholesale prices?

{sender_first_name}`,
  },
  {
    step_no: 4, channel: "social", day_offset: 6,
    body_template: "{Hi|Hello} {first_name}, a quick note from SUTRA: we have new Polki and Meenakari pieces in 925 silver. If {store} is adding silver this season, I can send prices and a few photos here.",
    wa_template_name: null, wa_template_lang: "en", wa_template_params: ["{first_name}", "{store}"],
  },
  {
    step_no: 5, channel: "email", day_offset: 9, is_followup_in_thread: true,
    body_template: `{first_name}, one more idea for {store}: for a first order we can put together a mixed trial set with no per-design minimum, and custom or private-label pieces later once they sell.

Reply "yes" and I'll send the line sheet today.

{sender_first_name}`,
  },
  {
    step_no: 6, channel: "email", day_offset: 14, is_followup_in_thread: true,
    body_template: `{Hi|Hello} {first_name}, I won't keep writing. If silver jewellery isn't a fit for {store} right now, no problem at all.

If it ever is, just reply to this email and I'll send our latest collection.

{Best|Warm regards},
{sender_first_name}`,
  },
];
