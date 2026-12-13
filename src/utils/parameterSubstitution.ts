/**
 * Parameter Substitution Utility for Rowt Parameterized Links
 * 
 * This utility handles the substitution of URL parameters into template URLs
 * for dynamic deep link generation.
 * 
 * Example:
 * Template: "merchant/{{publickey}}@{{domain}}"
 * Parameters: { publickey: "ABC123", domain: "merchant1.com" }
 * Result: "merchant/ABC123@merchant1.com"
 */

export interface ParameterValidationResult {
  isValid: boolean;
  errors: string[];
}

export interface SubstitutionResult {
  success: boolean;
  result?: string;
  errors: string[];
}

/**
 * Validates individual parameter values
 */
export function validateParameter(key: string, value: string): ParameterValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'string') {
    errors.push(`Parameter '${key}' must be a string`);
    return { isValid: false, errors };
  }

  // Check length limit
  if (value.length > 150) {
    errors.push(`Parameter '${key}' exceeds 150 character limit (${value.length} characters)`);
  }

  // Check for escape characters and potentially dangerous characters
  const dangerousChars = /[<>'"&\\\x00-\x1f\x7f-\x9f]/;
  if (dangerousChars.test(value)) {
    errors.push(`Parameter '${key}' contains invalid characters`);
  }

  // Check for script injection attempts
  const scriptPattern = /<script|javascript:|data:|vbscript:/i;
  if (scriptPattern.test(value)) {
    errors.push(`Parameter '${key}' contains potentially dangerous content`);
  }

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Validates all parameters in a parameter object
 */
export function validateParameters(parameters: Record<string, string>): ParameterValidationResult {
  const allErrors: string[] = [];

  for (const [key, value] of Object.entries(parameters)) {
    if (value === undefined) {
      continue;
    }
    const validation = validateParameter(key, value);
    allErrors.push(...validation.errors);
  }

  return {
    isValid: allErrors.length === 0,
    errors: allErrors
  };
}

interface ParsedPlaceholder {
  raw: string;
  name: string;
  optional: boolean;
  defaultValue?: string;
}

function parsePlaceholderToken(rawInner: string): ParsedPlaceholder {
  const trimmed = rawInner.trim();
  const eqIndex = trimmed.indexOf('=');
  if (eqIndex > 0) {
    const rawName = trimmed.slice(0, eqIndex).trim();
    const name = rawName.endsWith('?') ? rawName.slice(0, -1).trim() : rawName;
    return {
      raw: rawInner,
      name,
      optional: true,
      defaultValue: trimmed.slice(eqIndex + 1),
    };
  }
  if (trimmed.endsWith('?')) {
    return {
      raw: rawInner,
      name: trimmed.slice(0, -1).trim(),
      optional: true,
    };
  }
  return {
    raw: rawInner,
    name: trimmed,
    optional: false,
  };
}

/**
 * Extracts parameter placeholders from a template URL
 * Example: "merchant/{{publickey}}@{{domain}}" -> ["publickey", "domain"]
 */
export function extractPlaceholders(template: string): string[] {
  const placeholderRegex = /\{\{([^}]+)\}\}/g;
  const placeholders: string[] = [];
  let match;

  while ((match = placeholderRegex.exec(template)) !== null) {
    placeholders.push(parsePlaceholderToken(match[1]).name);
  }

  return placeholders;
}

/**
 * Checks if a URL contains parameter placeholders
 */
export function isParameterizedUrl(url: string): boolean {
  return /\{\{[^}]+\}\}/.test(url);
}

/**
 * Substitutes parameters into a template URL.
 *
 * - Placeholders in the scheme/host/path part are required unless marked optional
 *   (`{{name?}}`) or given a default (`{{name=default}}`).
 * - Query-string placeholders (after `?`) are treated as optional: when a query
 *   placeholder has no provided value (and no default), its query parameter entry
 *   is dropped cleanly without leaving dangling `?`/`&` or literal `{{name}}`.
 */
export function substituteParameters(
  template: string, 
  parameters: Record<string, string>
): SubstitutionResult {
  const errors: string[] = [];
  const safeParams = parameters ?? {};

  // Validate provided parameters first
  const validation = validateParameters(safeParams);
  if (!validation.isValid) {
    return {
      success: false,
      errors: validation.errors
    };
  }

  // Split into base, query, and hash fragment
  const hashIndex = template.indexOf('#');
  const beforeHash = hashIndex >= 0 ? template.slice(0, hashIndex) : template;
  const hashFragment = hashIndex >= 0 ? template.slice(hashIndex + 1) : null;

  const queryIndex = beforeHash.indexOf('?');
  const basePart = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const queryPart = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : null;

  const hasParam = (name: string): boolean =>
    Object.prototype.hasOwnProperty.call(safeParams, name) &&
    safeParams[name] !== undefined &&
    safeParams[name] !== '';

  const substituteSegment = (
    segment: string,
    missingRequired: string[],
  ): string => {
    return segment.replace(/\{\{([^}]+)\}\}/g, (_match, rawInner: string) => {
      const parsed = parsePlaceholderToken(rawInner);
      if (hasParam(parsed.name)) {
        return safeParams[parsed.name];
      }
      if (parsed.defaultValue !== undefined) {
        return parsed.defaultValue;
      }
      if (parsed.optional) {
        return '';
      }
      missingRequired.push(parsed.name);
      return `{{${rawInner}}}`;
    });
  };

  // Substitute required/optional placeholders in base part and fragment
  const missingRequired: string[] = [];
  const resolvedBase = substituteSegment(basePart, missingRequired);
  const resolvedHash =
    hashFragment !== null ? substituteSegment(hashFragment, missingRequired) : null;

  if (missingRequired.length > 0) {
    errors.push(`Missing required parameters: ${missingRequired.join(', ')}`);
    return {
      success: false,
      errors
    };
  }

  // Substitute query-string entries; drop entries whose placeholders are all absent
  let resolvedQuery: string | null = null;
  if (queryPart !== null) {
    const keptSegments: string[] = [];
    for (const rawSegment of queryPart.split('&')) {
      if (!rawSegment) {
        continue;
      }
      const tokens = Array.from(rawSegment.matchAll(/\{\{([^}]+)\}\}/g)).map(
        (m) => parsePlaceholderToken(m[1]),
      );

      if (tokens.length === 0) {
        keptSegments.push(rawSegment);
        continue;
      }

      const anyResolvable = tokens.some(
        (t) => hasParam(t.name) || t.defaultValue !== undefined,
      );
      if (!anyResolvable) {
        // Drop optional query param when no value or default is available
        continue;
      }

      const replaced = rawSegment.replace(
        /\{\{([^}]+)\}\}/g,
        (_match, rawInner: string) => {
          const parsed = parsePlaceholderToken(rawInner);
          if (hasParam(parsed.name)) {
            return safeParams[parsed.name];
          }
          if (parsed.defaultValue !== undefined) {
            return parsed.defaultValue;
          }
          return '';
        },
      );
      keptSegments.push(replaced);
    }

    if (keptSegments.length > 0) {
      resolvedQuery = keptSegments.join('&');
    }
  }

  let result = resolvedBase;
  if (resolvedQuery !== null) {
    result += `?${resolvedQuery}`;
  }
  if (resolvedHash !== null) {
    result += `#${resolvedHash}`;
  }

  // Check if any placeholders remain unsubstituted
  const remainingPlaceholders = extractPlaceholders(result);
  if (remainingPlaceholders.length > 0) {
    errors.push(`Unsubstituted placeholders found: ${remainingPlaceholders.join(', ')}`);
    return {
      success: false,
      errors
    };
  }

  return {
    success: true,
    result,
    errors: []
  };
}

/**
 * Extracts query parameters from a URL query string
 */
export function extractQueryParameters(queryString: string): Record<string, string> {
  const params: Record<string, string> = {};
  
  if (!queryString) {
    return params;
  }

  // Remove leading '?' if present
  const cleanQuery = queryString.startsWith('?') ? queryString.slice(1) : queryString;
  
  // Split by '&' and process each parameter
  cleanQuery.split('&').forEach(param => {
    const [key, value] = param.split('=');
    if (key && value !== undefined) {
      params[decodeURIComponent(key)] = decodeURIComponent(value);
    }
  });

  return params;
}
