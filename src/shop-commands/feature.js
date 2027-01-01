const { createFeatureCommand } = require("../features/feature-command");

// The shop bot's own switches; the support bot has its own /feature list.
module.exports = createFeatureCommand(["slip_check", "spend_total"]);
