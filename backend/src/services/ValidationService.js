const { validateBlueprint } = require('@blueops/validator');
const { createDefaultRegistry } = require('@blueops/generators');

const defaultGeneratorRegistry = createDefaultRegistry();

class ValidationService {
  /**
   * Runs the canonical isomorphic @blueops/validator engine plus generator
   * supports() compatibility rules on a Blueprint definition.
   */
  static validate(definition, options = {}) {
    const generators = options.generators || defaultGeneratorRegistry.list();
    return validateBlueprint(definition, {
      ...options,
      generators
    });
  }
}

module.exports = ValidationService;
