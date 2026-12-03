import { create } from 'zustand';

// Regional and city flags in thought clouds beside the balls at city zoom.
// Off by default: many clouds at once make the map stutter on phones and older
// laptops. Remembered per device, like the theme.
const KEY = 'wn.flagClouds';

function readStored(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

interface FlagCloudState {
  on: boolean;
  setOn: (on: boolean) => void;
}

export const useFlagClouds = create<FlagCloudState>((set) => ({
  on: readStored(),
  setOn: (on) => {
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      // Private mode: the choice resets next launch.
    }
    set({ on });
  },
}));
