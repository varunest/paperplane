// Vignette captions, keyed by vignette id (keys are fixed: other code depends on them).
// Each value is an array of variants; one is picked at random per ending.
// Tone: calm, warm, wry. Edit freely, but keep >= 2 per key.
export const captions = {
  dog: [
    'The dog is asleep on it. Probably for the best.',
    'The dog has questions, but mostly about whether paper is edible.',
    'A good dog, a warm patch of pavement, and a love letter used as a pillow.',
  ],
  pigeon: [
    "The pigeon read it. He's flattered, but it's not him.",
    'The pigeon takes it very seriously, then tries to eat the corner.',
    'The pigeon gives it a long look. Not his department.',
  ],
  fountain: [
    'The fountain has it now. The ink is running, a bit like you.',
    'It floats for a moment, very elegantly, and then gives up.',
    'The fountain makes wishes out of lesser things. Today it gets a letter.',
  ],
  pond: [
    'The ducks paddle over to read it. Nobody has ever written to them before.',
    'A love letter, adrift on the pond. The ducks are hoping it says bread.',
    "It's a little boat now: very sincere, going nowhere in particular.",
  ],
  windowCleaner: [
    'The window cleaner reads it, sighs, and keeps wiping.',
    'The window cleaner holds it up to the light. Lovely handwriting. Wrong window.',
    'A squeegee, a stranger, and a note that was not for him.',
  ],
  cafeTable: [
    'It lands between two coffees. Wrong table.',
    'Somebody was about to say something nice, and now they have to compete with this.',
    'The croissant is unharmed. The letter is slightly buttered.',
  ],
  tree: [
    'The tree keeps it. Trees are good at keeping things.',
    'Caught in the branches, still facing her direction.',
    'The tree has been waiting for something to hold, and takes this very seriously.',
  ],
};

export default captions;
