/** The keys that the panels know. None of them is a command of Illustrator: they work where the keyboard is in a panel, and not while somebody types. */
const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform ?? "");
const MOD = isMac ? "\u2318" : "Ctrl";
const ALT = isMac ? "\u2325" : "Alt";
export const SELECT_ANOTHER_LETTER = `${MOD} + click`;

export interface ShortcutGroup {
  title: string;
  /** Where the keyboard has to be. */
  where: string;
  keys: readonly (readonly [keys: string, what: string])[];
}

export const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: "Letters",
    where: "In the sheet of the main panel",
    keys: [
      ["Click", "Goes to the artboard of a letter, or makes one"],
      [SELECT_ANOTHER_LETTER, "Chooses one more letter, or lets go of it"],
      ["Shift + click", "Chooses the letter before and this one, for a pair or an edit of both"]
    ]
  },
  {
    title: "Fields",
    where: "In a field with a number",
    keys: [
      ["\u2191 \u2193", "One step up or down"],
      ["Shift + \u2191 \u2193", "Ten steps"],
      ["Return", "Sets what was typed"],
      ["Escape", "Takes it back"]
    ]
  },
  {
    title: "Kerning stage",
    where: "After a click on the letters of the stage",
    keys: [
      ["\u2190 \u2192", "Moves the letter towards the one before it, or away"],
      ["Shift + \u2190 \u2192", "Two steps"],
      [`${ALT} + \u2190 \u2192`, "One unit"],
      ["Tab", "The next pair, and with Shift the one before"],
      ["0", "No kerning"]
    ]
  },
  {
    title: "Lists and menus",
    where: "In a list that is open",
    keys: [
      ["\u2191 \u2193 Home End", "Goes through the list"],
      ["A letter", "Goes to the next name that begins with it"],
      ["Return", "Chooses"]
    ]
  },
  {
    title: "Everywhere in a panel",
    where: "While no field has the keyboard",
    keys: [
      [`${MOD} + Z`, "Undoes the last edit of the font"],
      [isMac ? "\u2318 + Shift + Z" : "Ctrl + Y", "Brings it back"],
      ["Escape", "Stops the opening of a large font"]
    ]
  }
];
