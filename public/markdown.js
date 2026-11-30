// Tokenize math before Markdown can consume TeX escapes and underscores.
(() => {
  const render = token => katex.renderToString(token.text, {displayMode:token.display, throwOnError:false, trust:false});
  marked.use({extensions:[{
    name:'displayMath', level:'block',
    start:src => src.search(/(?:^|\n)(?:\$\$|\\\[)/),
    tokenizer(src) {
      const match = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])(?:\n|$)/.exec(src);
      if(match)return {type:'displayMath',raw:match[0],text:match[1]??match[2],display:true};
    }, renderer:render
  },{
    name:'inlineMath',level:'inline',
    start:src => src.search(/\$|\\[([]/),
    tokenizer(src) {
      const match = /^(?:\$\$([\s\S]+?)\$\$|\$((?:\\.|[^$\n])+?)\$(?!\$)|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\])/.exec(src);
      if(match)return {type:'inlineMath',raw:match[0],text:match[1]??match[2]??match[3]??match[4],display:match[1]!==undefined||match[4]!==undefined};
    }, renderer:render
  }]});
  window.renderBrief = source => DOMPurify.sanitize(marked.parse(source), {FORBID_TAGS:['style','iframe','form'],FORBID_ATTR:['id','name']});
})();
