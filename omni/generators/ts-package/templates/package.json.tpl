{
    "name": "{{ vars.full_package_name }}",
    "type": "module",
    "description": "{{ inputs.package_description }}",
    "version": "{{ inputs.package_version }}",
    {% if not inputs.published %}
    "private": true,
    {% endif %}
    "license": "{{ inputs.package_license }}",
    {% if inputs.published %}
    "files": [
        "dist"
    ],
    "repository": {
        "type": "git",
        "url": "git+{{ vars.repository_url }}.git",
        "directory": "{{ vars.generated_dir }}"
    },
    "homepage": "{{ vars.repository_url }}#readme",
    "bugs": {
        "url": "{{ vars.repository_url }}/issues"
    },
    {% endif %}
    {% if inputs.package_type == 'script' %}
    "bin": "./dist/{{ inputs.package_name }}-cli.mjs",
    {% endif %}
    {% if inputs.package_type == 'lib' or inputs.package_type == 'ui-lib' or (inputs.package_type == 'script' and inputs.script_can_be_used_as_lib) %}
    "exports": {
        ".": {
            "types": "./dist/index.d.ts",
            "import": "./dist/index.mjs",
            "require": "./dist/index.mjs"
        }
    },
    {% endif %}
    {% if inputs.published %}
    "publishConfig": {
        "access": "{{ inputs.publish_access }}"
    },
    {% endif %}
    "dependencies": {
        {% if inputs.package_type == "script" %}
        "commander": "catalog:",
        "@commander-js/extra-typings": "catalog:"
        {% endif %}
    },
    "devDependencies": {
        "@{{ vars.scope_name }}/tsconfig": "workspace:^",
        "@{{ vars.scope_name }}/vite-config": "workspace:^",
        "@{{ vars.scope_name }}/vitest-config": "workspace:^",
        "vite": "catalog:",
        "vitest": "catalog:",
        {% if inputs.package_type == 'script' %}
        "@types/node": "catalog:",
            {% if inputs.shebang_executor == 'bun' %}
        "@types/bun": "catalog:",
            {% elif inputs.shebang_executor == 'deno' %}
        "@types/deno": "catalog:",
            {% endif %}
        {% endif %}
        {% if inputs.package_type == 'ui-lib' and inputs.component_test %}
        "@vitest/browser-playwright": "catalog:",
        "playwright": "catalog:",
        {% endif %}
        "typescript": "catalog:"
    }
}
