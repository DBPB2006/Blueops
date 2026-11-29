const { validateBlueprint } = require('@blueops/validator');

class ValidationService {
  /**
   * Runs the canonical isomorphic @blueops/validator engine on a Blueprint definition.
   * Always executed server-side before state transitions (validated / approved).
   */
  static validate(definition, options = {}) {
    return validateBlueprint(definition, options);
  }
}

module.exports = ValidationService;
