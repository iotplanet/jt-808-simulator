import {test,expect} from '@playwright/test';

test('初始化失败时隐藏登录表单，显示详情，重试成功后才展示注册状态',async({page})=>{
 let attempt=0;
 await page.route('**/api/v1/initialization',route=>{
  if(++attempt===1)return route.fulfill({status:503,json:{category:'io',message:'test service unavailable'}});
  return route.fulfill({json:{registrationOpen:false,legacy:'empty'}});
 });
 await page.goto('/');
 await expect(page.getByRole('alert')).toHaveText('无法连接工作区');
 await expect(page.getByText(/注册由执行端关闭/)).toHaveCount(0);
 await expect(page.getByLabel('用户名')).toHaveCount(0);
 await expect(page.locator('.workspace-info')).toHaveCount(0);
 await page.getByText('技术详情').click();
 await expect(page.getByText(/test service unavailable/)).toBeVisible();
 await page.getByRole('button',{name:'重试'}).click();
 await expect(page.getByLabel('用户名')).toBeVisible();
 await expect(page.getByText(/注册由执行端关闭/)).toBeVisible();
 await expect(page.locator('.workspace-failure')).toHaveCount(0);
 expect(attempt).toBe(2);
});
