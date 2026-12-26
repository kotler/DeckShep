// Stands in for native/mac-control-hook.swift where no Mac can build it. It speaks
// the same protocol and leaves out the check of who answers.
const net = require('node:net');

const chunks = [];
process.stdin.on('data', (data) => chunks.push(data));
process.stdin.on('end', () => {
  const event = Buffer.concat(chunks);
  const socket = net.connect(process.argv[3]);
  socket.on('error', () => process.exit(0));
  socket.on('close', () => process.exit(0));
  socket.write(
    JSON.stringify({
      protocol: 1,
      provider: 'claude',
      bytes: event.length,
      entry: process.env.CLAUDE_CODE_ENTRYPOINT,
    }) + '\n',
  );
  socket.write(event);
  let text = '';
  socket.on('data', (data) => {
    text += data;
    const answer = /^print (.*)\n/m.exec(text)?.[1];
    if (answer)
      process.stdout.write(answer + '\n', () => socket.end('printed\n'));
  });
});
