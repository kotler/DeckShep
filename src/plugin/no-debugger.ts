// Imported first, before anything takes time. Node otherwise opens a debugger on
// SIGUSR1, and any program of the user could then act as DeckShep towards its helpers.
process.on('SIGUSR1', () => {});
