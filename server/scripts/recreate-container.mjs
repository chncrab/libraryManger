export function recreateBooklibContainer(run) {
  run(["build", "booklib"]);
  run(["rm", "--stop", "--force", "booklib"]);
  run(["up", "-d", "--wait", "--wait-timeout", "60", "booklib"]);
}
