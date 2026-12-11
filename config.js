// The Movie Game — your settings.
// Paste your keys between the quotes (see README.md for where to get them).

window.MOVIE_GAME_CONFIG = {
  // From themoviedb.org → Settings → API.
  // Either the "API Key" or the longer "API Read Access Token" works.
  tmdbKey: "7974a0872c3eb6da8e8042283b17a4df",

  // From Firebase → Project settings → Your apps → Web app → "firebaseConfig".
  firebase: {
    apiKey: "AIzaSyCda4NNV5M2o27-XmE1z6sR7ohn5hW3-aw",
  authDomain: "movie-game-389f9.firebaseapp.com",
  projectId: "movie-game-389f9",
  storageBucket: "movie-game-389f9.firebasestorage.app",
  messagingSenderId: "12651652490",
  appId: "1:12651652490:web:581955c42ac195c9989473"
  },

  // Time limits (in hours).
  turnHours: 24,  // most time anyone gets after the other player's move
  openHours: 2,   // time you get once you open the game on your turn
};
