/**
 * The three fields with no other source, and the wording to put them in.
 *
 * Its own module, and a deliberately bare one. Two things need it that have
 * nothing else in common: the tool handlers, which enforce it, and the web
 * app's submit form, which now collects it. Keeping it in handlers.ts would
 * have pulled Zod and every schema onto the read path a stored plan is served
 * from -- not an Agent SDK reach, but the same mistake one size down.
 *
 * The ids are what write_itinerary checks against trip state, so they are the
 * part that must not drift. The question text is here because the same question
 * now reaches the traveller from two places -- a mid-run ask_user call and a
 * field on the form -- and it should read the same from both.
 */

export interface Elicitation {
  /** The question_id a QUESTION record is filed under. Checked by write_itinerary. */
  id: string;
  /** The itinerary field it settles, named the way a tool rejection names it. */
  field: string;
  question: string;
  /** Why it is being asked, which is what the page and the terminal lead with. */
  finding: string;
  whatItChanges: string;
  /** Shown under the form field. Not sent to a model. */
  placeholder: string;
}

export const REQUIRED_ELICITATIONS: Elicitation[] = [
  {
    id: 'bag-capacity',
    field: 'trip.bag_capacity_grams',
    question: 'How big is the bag you are taking, and how much are you willing to carry?',
    finding: 'A trip description cannot say how big your bag is.',
    whatItChanges: 'Whether the plan fits, and what gets cut if it does not.',
    placeholder: '40 litre carry-on, happy up to about 10kg',
  },
  {
    id: 'laundry-preference',
    field: 'trip.laundry_preference',
    question: 'How often are you willing to do laundry, and how?',
    finding: 'How many of each washable thing to carry comes from how often they are washed.',
    whatItChanges: 'How many shirts, socks and base layers you carry.',
    placeholder: 'Machine once a week, happy to rinse socks in a sink',
  },
  {
    id: 'rental-openness',
    field: 'trip.rental_openness',
    question: 'Are you open to renting or buying gear there rather than carrying it?',
    finding: 'Some things are cheaper or lighter to pick up where you are going than to carry.',
    whatItChanges: 'Whether a gap says buy before you go, buy there, or rent.',
    placeholder: 'Happy to rent bulky things, would rather own clothing',
  },
];
