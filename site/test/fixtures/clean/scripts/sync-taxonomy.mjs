if (process.argv[2] !== '--check') {
  console.error('expected --check');
  process.exit(2);
}
process.exit(0);
