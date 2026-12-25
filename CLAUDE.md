# SUTRA B2B Command Center

Rules from the owner. They apply to all code, templates, prompts and drafts here.

- **Never send a link to a store** (email, WhatsApp, Instagram; Drive, website or any other link), even if they ask.
  Stores get only the written message, with the line sheet attached as a PDF. `_shared/nolinks.ts` enforces it;
  the `wholesale_link` setting is only where the app fetches the PDF. Test: `deno run -A dev/nolinks-test.ts`.
- **Never tell a store how the wholesale price relates to retail** (no "40% off", no retail prices), in messages or in the line sheet. It's internal.
- Never offer stores a trial order.
- No message goes to a store that replied until the owner approves that exact text. Campaign launches are the owner's tap.
- B2B only: don't touch the Shopify website. Use free services only.
- This repo and its logs are public: no store data, phone numbers, emails, Drive links or keys.
