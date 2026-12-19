// Lets the app import the shared package (schedule, questions, labels) from ../shared.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, "..");
const config = getDefaultConfig(projectRoot);
config.watchFolders = [...(config.watchFolders ?? []), path.join(repoRoot, "shared"), path.join(repoRoot, "node_modules")];
config.resolver.nodeModulesPaths = [path.join(projectRoot, "node_modules"), path.join(repoRoot, "node_modules")];
module.exports = config;
