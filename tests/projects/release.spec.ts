import {test,expect} from '@playwright/test';
import metadata from '../../packages/workbench/package.json';

test('工作台使用发行图标，账号菜单显示当前发行版本和许可入口',async({page})=>{
 await page.goto('/');
 await page.locator('.auth-tabs button').last().click();
 await page.locator('input[name=username]').fill('release-'+Date.now());
 await page.locator('input[name=password]').fill('release-test-password');
 await page.locator('button[type=submit]').click();
 await page.locator('.account-name-button').click();
 await page.getByRole('menuitem',{name:'关于 JT808 Simulator'}).click();
 const about=page.getByRole('dialog',{name:'关于 JT808 Simulator'});
 await expect(about).toContainText(metadata.version);
 await expect(about).toContainText('THIRD_PARTY_NOTICES.md');
 await expect.poll(()=>about.locator('img').evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await about.getByRole('button',{name:'关闭'}).click();
 await expect(about).toHaveCount(0);
});
