// The Movie Game — your settings.
// Paste your keys between the quotes (see README.md for where to get them).

window.MOVIE_GAME_CONFIG = {
  // From themoviedb.org → Settings → API.
  // Either the "API Key" or the longer "API Read Access Token" works.
  tmdbKey: "PASTE_TMDB_KEY_HERE",

  // From Firebase → Project settings → Your apps → Web app → "firebaseConfig".
  firebase: {
    apiKey: "PASTE_HERE",
    authDomain: "PASTE_HERE",
    projectId: "PASTE_HERE",
    storageBucket: "PASTE_HERE",
    messagingSenderId: "PASTE_HERE",
    appId: "PASTE_HERE",
  },

  // Time limits (in hours).
  turnHours: 24,  // most time anyone gets after the other player's move
  openHours: 2,   // time you get once you open the game on your turn
};
