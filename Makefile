.PHONY: check help
.DEFAULT_GOAL := check

check:  ## Syntax-check every hook, validate the settings template, run the hook tests
	node -e "for (const f of require('fs').readdirSync('hooks').filter(x=>x.endsWith('.js')).map(x=>'hooks/'+x).concat(require('fs').readdirSync('legacy-discord').filter(x=>x.endsWith('.js')).map(x=>'legacy-discord/'+x))) require('child_process').execFileSync(process.execPath,['--check',f],{stdio:'inherit'})"
	node -e "JSON.parse(require('fs').readFileSync('settings.hooks.example.json','utf8'))"
	node --test hooks/

help:  ## Show targets
	@grep -hE '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST)
