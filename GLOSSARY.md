# QuoteDesk

A quoting app for field-service businesses: they send price quotes and documents for customers to view and sign, and share a digital business card.

## Language

### Who

**Business**:
A company that uses QuoteDesk to send quotes. All of its data is separate from every other business.
_Avoid_: Org, organization, tenant, account, workspace

**User**:
A person who signs in to QuoteDesk and works for one or more **Businesses** through a membership with a role.
_Avoid_: Account, staff, owner

**Contact**:
A person or company a **Business** sends **Quotes** or **Documents** to.
_Avoid_: Customer, client, lead (a lead becomes a **Contact**)

### What

**Quote**:
A priced offer from a **Business** to a **Contact**: line items, VAT, terms, and an optional signature. Each has a number unique within its **Business**.
_Avoid_: Offer, proposal, estimate, price quote

**Template**:
A reusable starting point for a new **Quote**: items, prices and texts, with no **Contact**.
_Avoid_: Preset, draft

**Document**:
A file or text, other than a **Quote**, that a **Business** sends for a **Contact** to read and sign.
_Avoid_: Contract, form

**Card**:
A **Business**'s digital business card, shared by a **Public link**.
_Avoid_: Profile, page

**Public link**:
The address a **Contact** opens to view and sign a **Quote** or **Document**, or to see a **Card**, without signing in.
_Avoid_: Share link, customer link

**Decision run**:
One automated or manual pass that built or changed a **Quote**, recording what triggered it and every choice it made.
_Avoid_: Log, AI history, run
