.PHONY: check help
.DEFAULT_GOAL := check

.PHONY: test-syntax test-settings test-unit

check: test-syntax test-settings test-unit  ## Syntax-check every hook, validate the settings template, run the hook tests

test-syntax:  ## Syntax-check every hook
	node -e "for (const f of require('fs').readdirSync('hooks').filter(x=>x.endsWith('.js')).map(x=>'hooks/'+x).concat(require('fs').readdirSync('legacy-discord').filter(x=>x.endsWith('.js')).map(x=>'legacy-discord/'+x))) require('child_process').execFileSync(process.execPath,['--check',f],{stdio:'inherit'})"

test-settings:  ## Validate the settings template parses as JSON
	node -e "JSON.parse(require('fs').readFileSync('settings.hooks.example.json','utf8'))"

test-unit:  ## Run the hook tests
	node --test 'hooks/*.test.js'

help:  ## Show targets
	@grep -hE '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST)
