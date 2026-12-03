// Cue dispatch: maps cue names to soft one-shots. Never throws on unknown names.
export function createSfx(ctx, music, ambience) {
  const cues = {
    throw: () => ambience.throwCue(),
    rustle: () => ambience.rustle(),
    updraft: () => ambience.fwip(),
    thermal: () => ambience.fwip(),
    stream: () => ambience.sing(),
    cross: (arg) => ambience.whoosh(arg),
    crumple: () => ambience.crumple(),
    delivered: () => music.delivered(),
    note: () => {
      const t = ctx.currentTime + 0.05;
      music.pluck(t, 84, 0.6, undefined, 3.5);
      music.pluck(t + 0.3, 88, 0.5, undefined, 3.5);
    },
  };
  return { play(name, arg) { cues[name]?.(arg); } };
}
