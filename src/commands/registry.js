const { Collection } = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const internalFiles = new Set(["registry.js", "helpers.js", "execute.js"]);

function loadCommands(dir) {
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".js") && !internalFiles.has(file))
    .sort()
    .map((file) => require(path.resolve(dir, file)));
}

/** Default: the original shop commands in this folder. Bots pass extra folders. */
function createRegistry(dirs = [__dirname]) {
  const commands = (Array.isArray(dirs) ? dirs : [dirs]).flatMap(loadCommands);
  const commandsByName = new Collection();
  const aliases = new Collection();

  for (const command of commands) {
    commandsByName.set(command.name, command);
    for (const alias of command.aliases) {
      aliases.set(alias, command.name);
    }
  }

  function resolve(name) {
    return commandsByName.get(name) || commandsByName.get(aliases.get(name));
  }

  return {
    all: commands,
    commandsByName,
    resolve
  };
}

module.exports = {
  createRegistry
};
