# Brand brief

How obento presents itself when we install and look after it for families as a service: positioning, name,
tiers, the promises we make, voice, look, and the LA/OC launch. The install side is in
[INSTALL-PLAYBOOK.md](INSTALL-PLAYBOOK.md).

_Drafted 2026-12-02._

## Positioning

Obento is a private home cloud for Los Angeles and Orange County families, installed in person and looked after
by us. We move a family's photos, files and email off Google onto hardware they own, then keep it running,
updated and backed up.

**One-line promise:** Your family's memories, kept at home. Looked after by us.

**Who it's for:**

- Households whose Google Photos or iCloud is full, and who would rather own the storage than pay rent on it
  forever
- Parents who want their kids' childhoods off ad platforms and out of AI training data
- Professionals who care about privacy but have no interest in becoming their own IT department

**What we are not:** a gadget, a subscription to someone else's cloud, or a hobbyist kit. The product is the
outcome: everything moved, nothing lost, and a local person to call.

## Name

Keep Obento. A bento is a meal packed at home, every part in its own compartment. That is the product: a
family's digital life, packed neatly and kept in the house.

It also gives the brand a premium, made-with-care feel that "NAS" and "server" never will. Most buyers will
never hear the word NAS from us.

**Watch-outs:** the food association needs the tagline beside it until people know us. Check domain, trademark
and social handle availability before spending on ads.

**One alternative worth weighing:** Kura (蔵), the Japanese fireproof storehouse where families kept their
valuables. It leans harder into security than Obento does, but it is colder and less familiar.

- [ ] Check domain, USPTO trademark and social handles for Obento
- [ ] Decide: Obento alone, or "Obento Home" as the consumer name

## Tiers

Two offers, named for what the family gets rather than what the box does. Prices are the current placeholders
from the unit-economics sheet.

| | Obento Home | Obento Private |
| --- | --- | --- |
| The promise | Your photos and files in your house, and a full copy of your email | Everything in Home, plus your email moved off Google for good |
| What we do | Install, move your Google Photos and Drive, set up every phone, keep a copy of your Gmail at home, back up offsite | Home, plus move your email and address to Proton, with the copy at home kept current |
| Hardware | About $1,127, yours to keep | Same |
| Setup | $1,500 | $2,500 |
| Care plan | $49 a month | $79 a month, plus Proton Family billed to you directly |
| Best for | Families whose photo storage is full | Families who want Google out of their lives entirely, inbox included |

Call the monthly fee a **care plan**, not a subscription. People resent subscriptions; they value someone
looking after something they own.

## Privacy and security promises

The brand rests on eight specific promises, each one something a customer can check. Publish them as "The
Obento Promises" on the site, in the contract and on a printed card left at install.

1. **You own it.** The hardware is yours outright and lives in your home. If you stop paying, it keeps working.
2. **We never hold your passwords.** You run the Google export yourself with us beside you. Your password vault
   is encrypted with a master password only you know, so even we can't read it.
3. **We come in only when invited.** Our remote access stays off until you open a support request. Every
   session is logged, and you can see the log.
4. **You can always get your backup back without us.** Copies are encrypted before they leave the house. You
   get your own key to them, sealed in your household record, and the offsite copy can't be deleted from the
   server, by ransomware or by us.
5. **Three copies, two places, tested.** Your files live on mirrored drives at home and in an encrypted offsite
   copy. We test a restore every quarter and send you the result.
6. **Nothing to sell.** No ads, no data sales, no AI training on your photos. Our only business is the care
   plan.
7. **Leave whenever you like.** Your files stay in open, standard formats. If you leave, we hand over everything
   needed to run it without us.
8. **If we go away, nothing does.** Your backup, network and web address are in your name, not ours. Your server
   keeps running without us, and a named partner can take over your care.

**The rule behind the promises:** say only what the system actually enforces. If Obento cannot yet guarantee a
promise technically, it stays off the site until it can.

## Passwords, succession and sharing

All three come down to who can still reach what when someone is missing. Each needs a standard step in every
install, not a judgment call on the day.

**Passwords**

- Every install sets up the family's password vault, with account recovery and emergency access between the
  adults, tested before we leave.
- We import passwords from Google, iCloud and browsers, then destroy the plain-text export files and turn off
  saving in the old places so there is one vault, not two.
- Passkeys mostly can't be moved yet. We leave them where they are and say so.
- Private tier: Proton Family includes Proton Pass, so passwords can live there instead. Decide per tier which
  vault we support.

**Succession: when a family member can't be there**

- Every install leaves a printed household record: the emergency sheet, the sealed backup key, and how to
  reach us.
- The adults get emergency access to each other's vaults and full sharing of each other's photos.
- The contract names who may instruct us if the account holder can't, and what proof we need.
- We remind families to set up Google Inactive Account Manager and Apple Legacy Contact for the accounts they
  keep.

**Succession: when Obento can't be there**

- The family owns the accounts that keep it running: the private network, the offsite backup and the web
  address. We are an invited admin.
- A named partner can take over care, and the setup is documented well enough for any capable technician to
  rebuild it.

**Sharing**

- Before anything is deleted from Google, we run a sharing audit: what they share out, what others share with
  them, and what each person decides. The customer signs it off.
- Photo links for grandparents and friends must keep working, through a share-only public page that exposes
  nothing else.
- Google shared albums and Drive files shared with others stop working when deleted. We warn first and
  re-share from the new system.
- Photos and files others shared with them are saved into their own library before migration.
- Two-parent households get one owner per photo, with partner sharing, so nothing is stored twice.

**What this means for the offer:** Obento Home does not require leaving Google. Google becomes a guest, not
the landlord. Obento Private is for families ready to leave entirely, with us handling the sharing fallout.

- [ ] Build the public share-links page before selling to anyone with grandparents
- [ ] Add an iCloud import path; most LA/OC families are on iPhone
- [ ] Draft the succession clause and the partner handoff agreement

## Voice

Calm, specific and quietly sure of itself, like a good family doctor or estate attorney. Never a hacker, never
a prepper, never fear. Premium shows as restraint: fewer words, each one exact.

| Use | Avoid |
| --- | --- |
| kept, at home, yours | stored, hosted, cloud |
| looked after, care plan | managed service, subscription |
| private by default | unhackable, bulletproof, 100% secure |
| encrypted with your key | military-grade encryption |
| your family's photos | your data, your assets |
| we can show you | trust us |
| off Google | escape Big Tech, they're spying on you |
| ready for anything | doomsday, off-grid, prepper |

**Rewrites:**

- Not "Military-grade encryption protects your data." Instead: "Your backups are encrypted before they leave
  the house, with a key only you hold."
- Not "Take back control from Big Tech." Instead: "Your photos live in your house now. Nobody else is looking
  at them."
- Not "Fully managed NAS solution." Instead: "We set it up, we keep it running, you just use your phone."

## Visual direction

The look is a well-made object in a calm home: lacquered bento box, not server rack. Restraint signals premium;
tech clichés signal cheap.

- **Color:** warm paper off-white backgrounds, near-black ink, one accent: deep indigo
  (#2F3E6B) for trust, used sparingly.
- **Type:** a refined serif for headlines, a quiet sans-serif for body text. Generous spacing.
- **Layout motif:** the bento grid. Content sits in clean, ordered compartments, echoing "everything in its
  place."
- **Photography:** real LA and OC homes, a parent scrolling old photos on a phone, the box on a shelf beside
  books, a technician with tidy cables. Warm light.
- **Never show:** padlocks, shields, hooded hackers, glowing circuit boards, cloud icons, binary code.
- **The physical touches:** a small engraved badge on the case and a printed household record left at install.
  The record holds the sealed backup key, the promises card and how to reach us. It is the brand at its most
  tangible.

## LA/OC launch

Start within about 45 minutes of Santa Ana so every install and house call is a short drive. Expand to the LA
Westside and South Bay once installs are routine.

- **Wave 1, Orange County:** Irvine, Tustin, Newport Beach, Costa Mesa, Huntington Beach, Laguna, Anaheim
  Hills, Yorba Linda
- **Wave 2, Los Angeles:** Westside, South Bay, Pasadena

**Where to advertise:**

- **Google Search**, geo-fenced to those ZIP codes, on moments of need: "Google Photos storage full", "iCloud
  storage full", "move off Google Photos", "home server setup near me"
- **Instagram and Facebook** for parents aged 30 to 55 in the same areas, led by the photo-library angle
- **Nextdoor**, where a local, named installer earns trust fastest
- **Referral partners** with privacy-minded clients: home AV and smart-home installers, estate attorneys,
  financial advisors

**Three ad angles:**

1. **The full-storage moment:** they just got the "storage full" warning
2. **Ownership:** stop renting space for your own memories
3. **Local and human:** a neighbor installs it and answers the phone

**Sample copy** (Google headlines are limited to 30 characters):

| Channel | Headline | Body |
| --- | --- | --- |
| Google Search | Your Photos, Kept at Home | Move your Google Photos to a private cloud in your house. Installed and looked after in Orange County. |
| Google Search | Storage Full? Own It Instead | Stop paying rent on your family's memories. Local install, your hardware, encrypted backups. |
| Instagram | Your kids' childhoods, kept at home | Twenty years of photos shouldn't live on an ad company's servers. Obento moves them into your house, keeps them backed up, and looks after it all. Now installing across Orange County. |
| Nextdoor | Local private cloud installs | I'm a Santa Ana dad who moved my family's photos off Google onto a home server. I now do the same for neighbors: setup, migration and ongoing care. Happy to answer questions here. |

- [ ] Pick the launch ZIP codes and a monthly ad budget
- [ ] Build a one-page site around the promises before ads go live
