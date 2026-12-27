module.exports = {
  extends: ['@commitlint/config-conventional'],
  // Dependabot writes its own messages, and its capital "Bump" is not optional.
  ignores: [
    (message) => message.includes('\nSigned-off-by: dependabot[bot] <'),
  ],
};
