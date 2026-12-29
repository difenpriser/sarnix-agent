// Strict single-action grammar: no inferred targets, arbitrary URLs or compound tasks.
export function quickCommand(text){
 const s=text.normalize('NFKC').replaceAll('ي','ی').replaceAll('ك','ک').replace(/[\u200c]/g,' ').replace(/\s+/g,' ').trim().toLowerCase().replace(/[.!؟?]$/,'');
 const match=/^(?:لطفا |لطفاً )?(?:برنامه )?(.+?) (?:رو |را )?باز (?:کن|بکن)$/.exec(s)||/^open (?:the )?(.+?)(?: app)?$/.exec(s);
 if(!match)return null;
 const names={'ماشین حساب':'calculator','ماشینحساب':'calculator','calculator':'calculator','نوت پد':'notepad','notepad':'notepad','اکسپلورر':'explorer','file explorer':'explorer','explorer':'explorer','وی اس کد':'vscode','vs code':'vscode','vscode':'vscode'};
 const target=names[match[1]];return target?{tool:'open_target',args:{target},label:match[1]}:null;
}
